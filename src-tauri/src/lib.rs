// Rust が受け持つのは、別ウインドウの管理、ファイルの読み書き、保存の窓・開く窓（取り込むファイルを読む窓を含む）、OS からの帳簿を開く要求、macOS の「終了」のメニュー・アプリの終了の要求、
// macOS のメニューバーの「表示」（表示の大きさの項目を画面へ送る）・「ファイル」の「履歴をクリア」（選ばれたことを画面へ送る）・アプリ名のメニューの「更新を確認…」（選ばれたことを画面へ送る）・メニューバーの文字、アプリの更新（確かめる・落とす・入れ替える・開き直す）、印刷の窓を出すことと PDF を書くこと（紙の中身は画面が作る）だけ。
// 帳簿の中身（JSON）は解釈せず、文字列のまま渡す。
#[cfg(target_os = "macos")]
mod app_terminate;
pub mod app_update;
pub mod book_windows;
pub mod csv_export;
mod export_file;
pub mod import_file;
pub mod menu_text;
pub mod paths;
pub mod pdf_export;
#[cfg(target_os = "macos")]
mod print_page;
#[cfg(target_os = "macos")]
mod quit_menu;
pub mod recent_books_menu;
pub mod storage;
pub mod terminate_wait;
pub mod update_menu;
pub mod zoom_menu;

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use csv_export::{CSV_EXTENSION, write_csv};
use import_file::{encode_import_file, read_import_file};
use paths::{YearFolders, create_new_year_folder};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath};

// アプリの設定のファイル（OS が決めるアプリの設定のフォルダの中）
const SETTINGS_FILE_NAME: &str = "settings.json";
// 設定の一時ファイルの名前の後ろ（`settings.json.tmp`）
const SETTINGS_TMP_SUFFIX: &str = "tmp";
// 読み書きできる年度のフォルダの一覧のファイル（アプリの設定のフォルダの中）。
// settings.json は画面が好きな中身に書き換えられるので、範囲はこちらで持つ。
const YEAR_FOLDERS_FILE_NAME: &str = "year-folders.txt";
// 窓で絞り込む、年度のフォルダの拡張子（保存形式.md 1章）
const YEAR_FOLDER_EXTENSION: &str = "keiricho";
// 窓に出す、年度のフォルダの種類の名前
const YEAR_FOLDER_FILTER_NAME: &str = "林檎の経理帳の帳簿";
// 窓に出す、CSV のファイルの種類の名前
const CSV_FILTER_NAME: &str = "CSV";
// 窓に出す、PDF のファイルの種類の名前
#[cfg(target_os = "macos")]
const PDF_FILTER_NAME: &str = "PDF";
#[cfg(target_os = "macos")]
// 画面へ送る、OS からの帳簿を開く要求のイベント（src/storage/tauriStorage.ts の YEAR_FOLDER_OPENED_EVENT と同じ名前）。
// 中身は持たず、要求は take_opened_year_folders で取り出す（画面の準備ができる前に来た要求も落とさないため）
const YEAR_FOLDER_OPENED_EVENT: &str = "year-folder-opened";

// OS から開く要求が来た年度のフォルダ（まだ画面が取り出していないもの）
#[derive(Default)]
struct OpenedYearFolders(Mutex<Vec<PathBuf>>);

#[tauri::command]
fn read_text(folders: State<YearFolders>, folder: String, path: String) -> Result<String, String> {
    let resolved = folders.resolve(&folder, &path)?;
    fs::read_to_string(&resolved).map_err(|error| format!("ファイルを読めません（{path}）: {error}"))
}

#[tauri::command]
fn list_dir(folders: State<YearFolders>, folder: String, path: Option<String>) -> Result<Vec<(String, bool)>, String> {
    storage::list_dir(&folders, &folder, path.as_deref())
}

#[tauri::command]
fn save_text(folders: State<YearFolders>, folder: String, path: String, text: String, device_id: String) -> Result<(), String> {
    storage::save_text(&folders, &folder, &path, &text, &device_id)
}

#[tauri::command]
fn remove_file(folders: State<YearFolders>, folder: String, path: String) -> Result<(), String> {
    storage::remove_file(&folders, &folder, &path)
}

// 空の年度のフォルダだけを消す（作りかけの帳簿の片づけ）。
#[tauri::command]
fn remove_year_folder(folders: State<YearFolders>, folder: String) -> Result<(), String> {
    storage::remove_empty_year_folder(&folders, &folder)
}

// 読み書きできる年度のフォルダで、いまもその場所にあるか。
#[tauri::command]
fn year_folder_exists(folders: State<YearFolders>, folder: String) -> Result<bool, String> {
    folders.is_available(&folder)
}

// 保存の窓で置く場所と名前を選ばせ、空の年度のフォルダを作る。選ばなかったときは None。
// 窓はメインスレッドを止めないよう、async のコマンドの中で出す。
#[tauri::command]
async fn create_year_folder(app: AppHandle, folders: State<'_, YearFolders>, default_name: String) -> Result<Option<String>, String> {
    let chosen = app
        .dialog()
        .file()
        .add_filter(YEAR_FOLDER_FILTER_NAME, &[YEAR_FOLDER_EXTENSION])
        .set_file_name(default_name)
        .blocking_save_file();
    let Some(chosen) = chosen else {
        return Ok(None);
    };
    let created = create_new_year_folder(&folders, &to_path(chosen)?)?;
    path_to_string(created).map(Some)
}

// 開く窓で年度のフォルダを選ばせ、読み書きできる範囲に足す。選ばなかったときは None。
// macOS では年度のフォルダは書類パッケージ（1つのファイルに見える）なので、ファイルを選ぶ窓で選ばせる。ほかの OS では普通のフォルダとして選ばせる。
#[tauri::command]
async fn pick_year_folder(app: AppHandle, folders: State<'_, YearFolders>) -> Result<Option<String>, String> {
    let dialog = app.dialog().file();
    #[cfg(target_os = "macos")]
    let chosen = dialog.add_filter(YEAR_FOLDER_FILTER_NAME, &[YEAR_FOLDER_EXTENSION]).blocking_pick_file();
    #[cfg(not(target_os = "macos"))]
    let chosen = dialog.blocking_pick_folder();
    let Some(chosen) = chosen else {
        return Ok(None);
    };
    let granted = folders.grant(&to_path(chosen)?)?;
    path_to_string(granted).map(Some)
}

// 保存の窓で場所と名前を選ばせ、CSV のファイルを書く。書けたら true、選ばなかったときは false。
// 書く場所は画面から受け取らず、選んだ場所は読み書きできる範囲にも設定にも残さない。
#[tauri::command]
async fn save_csv(app: AppHandle, default_name: String, text: String) -> Result<bool, String> {
    let chosen = app
        .dialog()
        .file()
        .add_filter(CSV_FILTER_NAME, &[CSV_EXTENSION])
        .set_file_name(default_name)
        .blocking_save_file();
    let Some(chosen) = chosen else {
        return Ok(false);
    };
    write_csv(&to_path(chosen)?, &text)?;
    Ok(true)
}

// 開く窓でファイルを1つ選ばせ、その中身を読んで返す（データの取り込み）。返すバイト列の形は import_file::encode_import_file。
// 読む場所は画面から受け取らず、選んだ場所は読み書きできる範囲にも設定にも残さない。上限を超えるファイルは読まない。
#[tauri::command]
async fn pick_import_file(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let read = match app.dialog().file().blocking_pick_file() {
        Some(chosen) => Some(read_import_file(&to_path(chosen)?)?),
        None => None,
    };
    encode_import_file(read).map(tauri::ipc::Response::new)
}

// 保存の窓で場所と名前を選ばせ、印刷の画面の紙を PDF に書く（用紙は A4、orientation は向き）。書けたら true、選ばなかったときは false。
// 書く場所は画面から受け取らず、選んだ場所は読み書きできる範囲にも設定にも残さない。書く先の決まりは CSV と同じ。
#[cfg(target_os = "macos")]
#[tauri::command]
async fn save_pdf(app: AppHandle, window: WebviewWindow, default_name: String, orientation: String) -> Result<bool, String> {
    let orientation = print_page::PaperOrientation::parse(&orientation)?;
    let _output = book_windows::WindowExport::new(&window);
    let chosen = app
        .dialog()
        .file()
        .add_filter(PDF_FILTER_NAME, &[pdf_export::PDF_EXTENSION])
        .set_file_name(default_name)
        .blocking_save_file();
    let Some(chosen) = chosen else {
        return Ok(false);
    };
    pdf_export::write_pdf(&to_path(chosen)?, |temp, target| print_page::save_pdf_file(&window, orientation, temp, target))?;
    Ok(true)
}

// 印刷の窓を出して、印刷の画面の紙を印刷する（用紙は A4、orientation は向き）。印刷したら true、窓で取りやめたときは false。
#[cfg(target_os = "macos")]
#[tauri::command]
async fn print_page(window: WebviewWindow, orientation: String) -> Result<bool, String> {
    let _output = book_windows::WindowExport::new(&window);
    print_page::print(&window, print_page::PaperOrientation::parse(&orientation)?)
}

// OS から開く要求が来た年度のフォルダを、読み書きできる範囲に足して取り出す（待ち行列は空にする）。
// 足せなかったもの（無くなった・フォルダでない）は、理由を出して飛ばす。
#[tauri::command]
fn take_opened_year_folders(folders: State<YearFolders>, opened: State<OpenedYearFolders>) -> Result<Vec<String>, String> {
    let requested: Vec<PathBuf> = std::mem::take(&mut *opened.0.lock().map_err(|_| "開く要求を読めません".to_string())?);
    let mut granted = Vec::new();
    for path in requested {
        match folders.grant(&path).and_then(path_to_string) {
            Ok(folder) => granted.push(folder),
            Err(error) => eprintln!("開く要求の帳簿を開けない（{}）: {error}", path.display()),
        }
    }
    Ok(granted)
}

fn to_path(chosen: FilePath) -> Result<PathBuf, String> {
    chosen.into_path().map_err(|error| format!("選んだ場所が分かりません: {error}"))
}

fn path_to_string(path: PathBuf) -> Result<String, String> {
    path.into_os_string()
        .into_string()
        .map_err(|path| format!("帳簿の場所に使えない文字があります: {}", PathBuf::from(path).display()))
}

// 設定がまだない（初めて起動した）ときは None。
#[tauri::command]
fn read_settings(app: AppHandle) -> Result<Option<String>, String> {
    let path = settings_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|error| format!("アプリの設定を読めません: {error}"))
}

#[tauri::command]
fn write_settings(app: AppHandle, text: String) -> Result<(), String> {
    let path = settings_path(&app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| format!("アプリの設定のフォルダを作れません: {error}"))?;
    }
    storage::save_atomic_with(&path, &text, SETTINGS_TMP_SUFFIX, |_| {})
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_config_dir(app)?.join(SETTINGS_FILE_NAME))
}

fn app_config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map_err(|error| format!("アプリの設定の場所が分かりません: {error}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // 開く要求は setup の前（起動のとき）にも来るので、待ち行列は最初から持つ
        .manage(Mutex::new(book_windows::BookWindows::default()))
        .on_window_event(book_windows::on_event)
        .manage(OpenedYearFolders::default())
        .manage(app_update::AppUpdate::default())
        .invoke_handler(tauri::generate_handler![
            book_windows::open_book_window,
            book_windows::take_book_window_request,
            book_windows::complete_book_transfer,
            book_windows::set_book_window_places,
            book_windows::list_book_window_places,
            book_windows::close_book_windows,
            read_text,
            list_dir,
            save_text,
            remove_file,
            remove_year_folder,
            year_folder_exists,
            create_year_folder,
            pick_year_folder,
            save_csv,
            pick_import_file,
            #[cfg(target_os = "macos")]
            save_pdf,
            #[cfg(target_os = "macos")]
            print_page,
            take_opened_year_folders,
            read_settings,
            write_settings,
            app_update::check_update,
            app_update::download_update,
            app_update::cancel_update_download,
            app_update::install_update,
            app_update::restart_app,
            #[cfg(target_os = "macos")]
            app_terminate::reply_terminate
        ])
        .setup(|app| {
            let list_file = app_config_dir(app.handle())?.join(YEAR_FOLDERS_FILE_NAME);
            app.manage(YearFolders::load(&list_file)?);
            #[cfg(target_os = "macos")]
            app_terminate::install(app.handle());
            Ok(())
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| {
            let menu = quit_menu::build(app)?;
            zoom_menu::add_items(app, &menu)?;
            recent_books_menu::add_item(app, &menu)?;
            update_menu::add_item(app, &menu)?;
            menu_text::translate(&menu)?;
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            zoom_menu::on_event(app, &event);
            recent_books_menu::on_event(app, &event);
            update_menu::on_event(app, &event);
            quit_menu::on_event(app, event);
        });
    builder
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(on_run_event);
}

// Finder で年度のフォルダを開いた（ダブルクリック・アプリのアイコンへのドロップ）ときの要求を受ける。
#[cfg(target_os = "macos")]
fn on_run_event(app: &AppHandle, event: tauri::RunEvent) {
    use tauri::Emitter;
    let tauri::RunEvent::Opened { urls } = event else {
        return;
    };
    let paths: Vec<PathBuf> = urls.iter().filter_map(|url| url.to_file_path().ok()).collect();
    if paths.is_empty() {
        return;
    }
    match app.state::<OpenedYearFolders>().0.lock() {
        Ok(mut opened) => opened.extend(paths),
        Err(_) => {
            eprintln!("開く要求を受けられない");
            return;
        }
    }
    if let Err(error) = app.emit(YEAR_FOLDER_OPENED_EVENT, ()) {
        eprintln!("開く要求を画面へ送れない: {error}");
    }
}

#[cfg(not(target_os = "macos"))]
fn on_run_event(_app: &AppHandle, _event: tauri::RunEvent) {}
