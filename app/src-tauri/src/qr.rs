//! QR code decoding via rqrr. Supports decoding from image file paths
//! and from raw RGBA region buffers (e.g. from canvas or screen capture).

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::{ImageBuffer, ImageFormat, Luma, Rgba};
use rqrr::PreparedImage;
use screenshots::Screen;
use serde::Serialize;
use std::io::Cursor;

/// Convert RGBA pixel buffer to grayscale luma (one byte per pixel).
/// Uses standard luminance weights: 0.299*R + 0.587*G + 0.114*B.
fn rgba_to_luma(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let expected = (width as usize)
        .checked_mul(height as usize)?
        .checked_mul(4)?;
    if rgba.len() < expected {
        return None;
    }
    let mut luma = Vec::with_capacity((width as usize) * (height as usize));
    for chunk in rgba.chunks_exact(4) {
        let r = chunk[0] as f32;
        let g = chunk[1] as f32;
        let b = chunk[2] as f32;
        let y = (0.299 * r + 0.587 * g + 0.114 * b).round().clamp(0., 255.);
        luma.push(y as u8);
    }
    Some(luma)
}

/// Decode all QR codes found in a luma (grayscale) image buffer.
fn decode_from_luma(luma: &[u8], width: u32, height: u32) -> Vec<String> {
    let Some(buf) = ImageBuffer::<Luma<u8>, Vec<u8>>::from_raw(width, height, luma.to_vec()) else {
        return vec![];
    };
    let mut prepared = PreparedImage::prepare(buf);
    let grids = prepared.detect_grids();
    let mut results = Vec::with_capacity(grids.len());
    for grid in grids {
        if let Ok((_meta, content)) = grid.decode() {
            results.push(content.to_string());
        }
    }
    results
}

/// Decode QR code(s) from an image file at the given path.
/// Supports common formats (PNG, JPEG, GIF, etc.) via the `image` crate.
#[tauri::command]
pub fn decode_qr_from_image(path: String) -> Result<Vec<String>, String> {
    let img = image::open(&path).map_err(|e| e.to_string())?;
    let luma = img.to_luma8();
    let (width, height) = luma.dimensions();
    let luma_slice = luma.as_raw();
    Ok(decode_from_luma(luma_slice, width, height))
}

/// Decode QR code(s) from a raw RGBA image buffer (e.g. from canvas or screen capture).
/// `image_bytes` must be exactly width * height * 4 bytes (RGBA).
#[tauri::command]
pub fn decode_qr_from_region(
    image_bytes: Vec<u8>,
    width: u32,
    height: u32,
) -> Result<Vec<String>, String> {
    let luma = rgba_to_luma(&image_bytes, width, height)
        .ok_or_else(|| "Invalid image buffer: size does not match width*height*4".to_string())?;
    Ok(decode_from_luma(&luma, width, height))
}

fn intersect_rect(
    ax: i32,
    ay: i32,
    aw: u32,
    ah: u32,
    bx: i32,
    by: i32,
    bw: u32,
    bh: u32,
) -> Option<(i32, i32, u32, u32)> {
    let aw_i = i32::try_from(aw).ok()?;
    let ah_i = i32::try_from(ah).ok()?;
    let bw_i = i32::try_from(bw).ok()?;
    let bh_i = i32::try_from(bh).ok()?;

    let a_right = ax.saturating_add(aw_i);
    let a_bottom = ay.saturating_add(ah_i);
    let b_right = bx.saturating_add(bw_i);
    let b_bottom = by.saturating_add(bh_i);

    let ix0 = ax.max(bx);
    let iy0 = ay.max(by);
    let ix1 = a_right.min(b_right);
    let iy1 = a_bottom.min(b_bottom);

    if ix1 <= ix0 || iy1 <= iy0 {
        return None;
    }

    let iw = u32::try_from(ix1 - ix0).ok()?;
    let ih = u32::try_from(iy1 - iy0).ok()?;
    Some((ix0, iy0, iw, ih))
}


/// Combined result of a screen capture + QR decode operation.
#[derive(Debug, Serialize)]
pub struct CaptureResult {
    pub values: Vec<String>,
    /// Base64-encoded PNG of the captured region, or empty string if encoding fails.
    pub image_b64: String,
}

/// Capture a global screen rectangle and decode QR code(s) from it.
/// `x`/`y` are virtual-desktop coordinates (can be negative on multi-monitor setups).
#[tauri::command]
pub fn capture_and_decode_region(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Result<CaptureResult, String> {
    if width == 0 || height == 0 {
        return Ok(CaptureResult { values: vec![], image_b64: String::new() });
    }

    let screens = Screen::all().map_err(|e| e.to_string())?;
    if screens.is_empty() {
        return Err("No screens available for capture".to_string());
    }

    let mut region_rgba =
        vec![0u8; (width as usize).saturating_mul(height as usize).saturating_mul(4)];

    for screen in screens {
        let di = screen.display_info;
        let sx = di.x;
        let sy = di.y;
        let sw = di.width;
        let sh = di.height;

        let Some((ix, iy, iw, ih)) = intersect_rect(x, y, width, height, sx, sy, sw, sh) else {
            continue;
        };

        let local_x = ix.saturating_sub(sx);
        let local_y = iy.saturating_sub(sy);

        let img = screen
            .capture_area(local_x, local_y, iw, ih)
            .map_err(|e| e.to_string())?;

        let buf = img.as_raw();
        let row_bytes = (iw as usize).saturating_mul(4);

        for row in 0..(ih as usize) {
            let src_row = row.saturating_mul(row_bytes);
            let dst_row_y = (iy - y) as usize + row;
            let dst_row_x = (ix - x) as usize;
            let dst_row = (dst_row_y * width as usize + dst_row_x) * 4;

            if src_row + row_bytes > buf.len() || dst_row + row_bytes > region_rgba.len() {
                continue;
            }

            for col in 0..(iw as usize) {
                let s = src_row + col * 4;
                let d = dst_row + col * 4;
                // screenshots crate returns RGBA image buffers.
                region_rgba[d] = buf[s];
                region_rgba[d + 1] = buf[s + 1];
                region_rgba[d + 2] = buf[s + 2];
                region_rgba[d + 3] = buf[s + 3];
            }
        }
    }

    let luma = rgba_to_luma(&region_rgba, width, height)
        .ok_or_else(|| "Invalid capture buffer".to_string())?;
    let values = decode_from_luma(&luma, width, height);

    // Encode the captured RGBA buffer as a base64 PNG for display in the UI.
    let image_b64 = ImageBuffer::<Rgba<u8>, Vec<u8>>::from_raw(width, height, region_rgba)
        .map(|img| {
            let mut buf = Cursor::new(Vec::new());
            if img.write_to(&mut buf, ImageFormat::Png).is_ok() {
                BASE64.encode(buf.into_inner())
            } else {
                String::new()
            }
        })
        .unwrap_or_default();

    Ok(CaptureResult { values, image_b64 })
}
