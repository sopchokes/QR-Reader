use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize)]
pub struct VirtualScreenBounds {
  pub x: i32,
  pub y: i32,
  pub width: u32,
  pub height: u32,
  pub scale_factor: f64,
}

#[tauri::command]
pub fn get_virtual_screen_bounds(app: tauri::AppHandle) -> Result<VirtualScreenBounds, String> {
  let mut monitors = app
    .available_monitors()
    .map_err(|e| e.to_string())?;

  if monitors.is_empty() {
    if let Some(primary) = app
      .primary_monitor()
      .map_err(|e| e.to_string())?
    {
      monitors.push(primary);
    }
  }

  if monitors.is_empty() {
    return Err("No monitors detected".to_string());
  }

  let scale_factor = app
    .primary_monitor()
    .map_err(|e| e.to_string())?
    .map(|m| m.scale_factor())
    .unwrap_or(1.0);

  let mut min_x = i32::MAX;
  let mut min_y = i32::MAX;
  let mut max_x = i32::MIN;
  let mut max_y = i32::MIN;

  for m in monitors {
    let pos = m.position();
    let size = m.size();

    min_x = min_x.min(pos.x);
    min_y = min_y.min(pos.y);
    max_x = max_x.max(pos.x.saturating_add_unsigned(size.width));
    max_y = max_y.max(pos.y.saturating_add_unsigned(size.height));
  }

  let width = max_x
    .saturating_sub(min_x)
    .try_into()
    .map_err(|_| "Invalid virtual screen width".to_string())?;
  let height = max_y
    .saturating_sub(min_y)
    .try_into()
    .map_err(|_| "Invalid virtual screen height".to_string())?;

  Ok(VirtualScreenBounds {
    x: min_x,
    y: min_y,
    width,
    height,
    scale_factor,
  })
}

