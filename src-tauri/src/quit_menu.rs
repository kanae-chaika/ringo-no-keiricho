// macOS の「終了」（⌘Q）。既定の項目は、ウインドウを閉じる要求を通さずにアプリを終えるので、画面が入力中の行を保存できない。
// 既定のメニューの「終了」を、ウインドウを閉じる項目に差し替える。最後のウインドウが閉じると、アプリは終わる。
use tauri::menu::{Menu, MenuEvent, MenuItem};
use tauri::{AppHandle, Manager, Wry};

const QUIT_MENU_ID: &str = "quit";
const QUIT_ACCELERATOR: &str = "CmdOrCtrl+Q";

// 既定のメニューは、先頭がアプリ名のメニューで、その最後の項目が「終了」。
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    let items = menu.items()?;
    let app_menu = items
        .first()
        .and_then(|item| item.as_submenu())
        .ok_or(tauri::Error::UnexpectedMenuKind)?;
    let quit_position = app_menu
        .items()?
        .len()
        .checked_sub(1)
        .ok_or(tauri::Error::UnexpectedMenuKind)?;
    app_menu.remove_at(quit_position)?;
    let text = format!("{}を終了", app.package_info().name);
    let quit = MenuItem::with_id(app, QUIT_MENU_ID, text, true, Some(QUIT_ACCELERATOR))?;
    app_menu.append(&quit)?;
    Ok(menu)
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    if event.id().as_ref() != QUIT_MENU_ID {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        if let Err(error) = window.close() {
            eprintln!("ウインドウを閉じられない: {error}");
        }
    }
}
