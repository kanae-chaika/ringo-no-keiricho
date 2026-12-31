// macOS のメニューバーのアプリ名のメニューの「更新を確認…」（要件定義.md 3章「アプリの更新」）。
// 確かめるのも結果を出すのも画面。ここは元のウインドウを前に出し、選ばれたことをイベントで画面へ送るだけ。

// 選ばれたことを画面へ送るイベント。中身は持たない（src/storage/tauriStorage.ts の UPDATE_CHECK_REQUESTED_EVENT と同じ名前）
pub const UPDATE_CHECK_REQUESTED_EVENT: &str = "update-check-requested";

pub const UPDATE_CHECK_MENU_ID: &str = "update-check";

#[cfg(target_os = "macos")]
pub use macos::{add_item, on_event};

#[cfg(target_os = "macos")]
mod macos {
    use super::{UPDATE_CHECK_MENU_ID, UPDATE_CHECK_REQUESTED_EVENT};
    use tauri::menu::{Menu, MenuEvent, MenuItem};
    use tauri::{AppHandle, Emitter, Manager, Wry};

    // 既定のメニューの先頭（アプリ名のメニュー）の、「○○について」のすぐ下に入れる
    pub fn add_item(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<()> {
        let items = menu.items()?;
        let app_menu = items
            .first()
            .and_then(|item| item.as_submenu())
            .ok_or(tauri::Error::UnexpectedMenuKind)?;
        let check = MenuItem::with_id(app, UPDATE_CHECK_MENU_ID, "更新を確認…", true, None::<&str>)?;
        app_menu.insert(&check, 1)
    }

    pub fn on_event(app: &AppHandle, event: &MenuEvent) {
        if event.id().as_ref() != UPDATE_CHECK_MENU_ID {
            return;
        }
        // 結果の窓は元のウインドウに出る。別ウインドウの後ろや、しまってあるときも見えるように、前に出す
        if let Some(window) = app.get_webview_window("main")
            && let Err(error) = window.unminimize().and_then(|()| window.set_focus())
        {
            eprintln!("元のウインドウを前に出せない: {error}");
        }
        if let Err(error) = app.emit_to("main", UPDATE_CHECK_REQUESTED_EVENT, ()) {
            eprintln!("更新を確かめる要求を画面へ送れない: {error}");
        }
    }
}
