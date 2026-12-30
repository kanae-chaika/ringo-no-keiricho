// macOS のメニューバーの「表示」の、表示の大きさの項目（拡大・縮小・100%に戻す。要件定義.md 3章「表示の大きさ」）。
// 大きさは画面（store）が1か所で持つ。ここは選ばれた項目を、イベントで画面へ送るだけ（画面のキー・ボタンと同じ値を動かすため）。

// 選ばれた項目を画面へ送るイベント。payload は "in"・"out"・"reset"（src/storage/tauriStorage.ts の ZOOM_REQUESTED_EVENT と同じ名前）
pub const ZOOM_REQUESTED_EVENT: &str = "zoom-requested";

pub const ZOOM_IN_MENU_ID: &str = "zoom-in";
pub const ZOOM_OUT_MENU_ID: &str = "zoom-out";
pub const ZOOM_RESET_MENU_ID: &str = "zoom-reset";

// メニューの項目の ID から、画面へ送る中身を決める。表示の大きさの項目でなければ None
pub fn zoom_action_of(id: &str) -> Option<&'static str> {
    match id {
        ZOOM_IN_MENU_ID => Some("in"),
        ZOOM_OUT_MENU_ID => Some("out"),
        ZOOM_RESET_MENU_ID => Some("reset"),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
pub use macos::{add_items, on_event};

#[cfg(target_os = "macos")]
mod macos {
    use super::{ZOOM_IN_MENU_ID, ZOOM_OUT_MENU_ID, ZOOM_REQUESTED_EVENT, ZOOM_RESET_MENU_ID, zoom_action_of};
    use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
    use tauri::{AppHandle, Emitter, Wry};

    // 既定のメニュー（Menu::default）の「View」。ID が無いので、名前で探す
    const DEFAULT_VIEW_MENU_TEXT: &str = "View";
    const VIEW_MENU_TEXT: &str = "表示";
    // Tauri のキーの指定は、文字ではなくキーの位置で読む（「+」は読めない）。拡大は shift + =（US 配列の + の位置）にする
    const ZOOM_IN_ACCELERATOR: &str = "CmdOrCtrl+Shift+=";
    const ZOOM_OUT_ACCELERATOR: &str = "CmdOrCtrl+-";
    const ZOOM_RESET_ACCELERATOR: &str = "CmdOrCtrl+0";

    // 既定のメニューの「View」を「表示」にし、先頭に「拡大」「縮小」「100%に戻す」と区切りの線を入れる（全画面の項目は残す）
    pub fn add_items(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<()> {
        let view_menu = menu
            .items()?
            .into_iter()
            .filter_map(|item| item.as_submenu().cloned())
            .find(|submenu| submenu.text().is_ok_and(|text| text == DEFAULT_VIEW_MENU_TEXT))
            .ok_or(tauri::Error::UnexpectedMenuKind)?;
        view_menu.set_text(VIEW_MENU_TEXT)?;
        let zoom_in = MenuItem::with_id(app, ZOOM_IN_MENU_ID, "拡大", true, Some(ZOOM_IN_ACCELERATOR))?;
        let zoom_out = MenuItem::with_id(app, ZOOM_OUT_MENU_ID, "縮小", true, Some(ZOOM_OUT_ACCELERATOR))?;
        let zoom_reset = MenuItem::with_id(app, ZOOM_RESET_MENU_ID, "100%に戻す", true, Some(ZOOM_RESET_ACCELERATOR))?;
        let separator = PredefinedMenuItem::separator(app)?;
        view_menu.insert_items(&[&zoom_in, &zoom_out, &zoom_reset, &separator], 0)
    }

    pub fn on_event(app: &AppHandle, event: &MenuEvent) {
        let Some(action) = zoom_action_of(event.id().as_ref()) else {
            return;
        };
        if let Err(error) = app.emit(ZOOM_REQUESTED_EVENT, action) {
            eprintln!("表示の大きさの要求を画面へ送れない: {error}");
        }
    }
}
