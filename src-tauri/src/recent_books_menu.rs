// macOS のメニューバーの「ファイル」の「履歴をクリア」（最近開いた帳簿の一覧を全部空にする。要件定義.md の画面の表の「はじめの画面」）。
// 一覧は画面（store）が設定に持つ。ここは選ばれたことを、イベントで画面へ送るだけ。

// 選ばれたことを画面へ送るイベント。中身は持たない（src/storage/tauriStorage.ts の CLEAR_RECENT_BOOKS_REQUESTED_EVENT と同じ名前）
pub const CLEAR_RECENT_BOOKS_REQUESTED_EVENT: &str = "clear-recent-books-requested";

pub const CLEAR_RECENT_BOOKS_MENU_ID: &str = "clear-recent-books";

#[cfg(target_os = "macos")]
pub use macos::{add_item, on_event};

#[cfg(target_os = "macos")]
mod macos {
    use super::{CLEAR_RECENT_BOOKS_MENU_ID, CLEAR_RECENT_BOOKS_REQUESTED_EVENT};
    use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
    use tauri::{AppHandle, Emitter, Wry};

    // 既定のメニュー（Menu::default）の「File」。ID が無いので、名前で探す（日本語にするのは menu_text.rs。その前に呼ぶ）
    const DEFAULT_FILE_MENU_TEXT: &str = "File";

    // 既定のメニューの「File」の末尾に、区切りの線と「履歴をクリア」を入れる
    pub fn add_item(app: &AppHandle, menu: &Menu<Wry>) -> tauri::Result<()> {
        let file_menu = menu
            .items()?
            .into_iter()
            .filter_map(|item| item.as_submenu().cloned())
            .find(|submenu| submenu.text().is_ok_and(|text| text == DEFAULT_FILE_MENU_TEXT))
            .ok_or(tauri::Error::UnexpectedMenuKind)?;
        let separator = PredefinedMenuItem::separator(app)?;
        let clear = MenuItem::with_id(app, CLEAR_RECENT_BOOKS_MENU_ID, "履歴をクリア", true, None::<&str>)?;
        file_menu.append_items(&[&separator, &clear])
    }

    pub fn on_event(app: &AppHandle, event: &MenuEvent) {
        if event.id().as_ref() != CLEAR_RECENT_BOOKS_MENU_ID {
            return;
        }
        if let Err(error) = app.emit(CLEAR_RECENT_BOOKS_REQUESTED_EVENT, ()) {
            eprintln!("履歴をクリアする要求を画面へ送れない: {error}");
        }
    }
}
