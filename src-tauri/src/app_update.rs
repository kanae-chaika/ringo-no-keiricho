// アプリの更新（要件定義.md 3章「アプリの更新」）。GitHub Releases の latest.json を読み、新しいバージョンを落とし、アプリを入れ替えて開き直す。
// いつ確かめるか・いつ入れ替えるかは画面が決める。帳簿の保存を終えてから入れ替えるため、落とす・入れ替える・開き直すを別のコマンドにする。
// 送るのは、ファイルを読む要求だけ。帳簿の中身と場所は扱わない。
// 落としたものの署名（tauri.conf.json の pubkey）は、更新のプラグインが、落とした直後と入れ替える直前に確かめる。
use std::io::ErrorKind;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_updater::{Error, Update, UpdaterExt};
use tokio::task::AbortHandle;

const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
// つながったまま止まった通信を、残し続けないための上限
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Default)]
struct Pending {
    update: Option<Update>,
    // 落としている間だけ入れる。やめるときに止める
    download: Option<AbortHandle>,
    // 落とし終えたもの。あとから別の確認が終わっても食い違わないように、どの版かと組で持つ
    downloaded: Option<(Update, Vec<u8>)>,
}

#[derive(Default)]
pub struct AppUpdate(Mutex<Pending>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    current_version: String,
    new_version: Option<String>,
}

// 失敗の種類。画面の文は src/stores/errorText.ts の describeUpdateFailure が決める
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FailureKind {
    // つながらない・配る場所にファイルが無い
    Network,
    // 「アプリケーション」に移さずに開いている（.dmg の中や、macOS が移した読み出し専用の場所）
    NotInstalled,
    Permission,
    // 入れ替えに失敗し、前のアプリも元の場所に戻せなかった。detail は前のアプリの場所
    NotRestored,
    Other,
}

#[derive(Debug, Serialize)]
pub struct UpdateFailure {
    kind: FailureKind,
    detail: String,
}

impl UpdateFailure {
    fn other(detail: &str) -> Self {
        Self { kind: FailureKind::Other, detail: detail.to_owned() }
    }
}

impl From<Error> for UpdateFailure {
    fn from(error: Error) -> Self {
        eprintln!("更新できない: {error:?}");
        let kind = match &error {
            Error::Reqwest(_) | Error::Network(_) | Error::ReleaseNotFound => FailureKind::Network,
            Error::TempDirNotOnSameMountPoint => FailureKind::NotInstalled,
            Error::Io(io) => failure_kind_of_io(io.kind()),
            Error::PreviousAppNotRestored(path) => {
                return Self { kind: FailureKind::NotRestored, detail: path.display().to_string() };
            }
            _ => FailureKind::Other,
        };
        Self { kind, detail: error.to_string() }
    }
}

pub fn failure_kind_of_io(kind: ErrorKind) -> FailureKind {
    match kind {
        ErrorKind::ReadOnlyFilesystem => FailureKind::NotInstalled,
        ErrorKind::PermissionDenied => FailureKind::Permission,
        _ => FailureKind::Other,
    }
}

// 落としたアプリを Finder で移さずに開くと、macOS は読み出し専用の別の場所に写して動かす。そこでは入れ替えられない
pub fn is_translocated(executable: &Path) -> bool {
    executable.components().any(|part| part.as_os_str() == "AppTranslocation")
}

// 閲覧のみの別ウインドウからは更新しない（保存を終えられるのは、元のウインドウだけのため）
fn require_main(window: &WebviewWindow) -> Result<(), UpdateFailure> {
    if window.label() == "main" { Ok(()) } else { Err(UpdateFailure::other("元のウインドウから更新してください")) }
}

fn lock(state: &AppUpdate) -> Result<std::sync::MutexGuard<'_, Pending>, UpdateFailure> {
    state.0.lock().map_err(|_| UpdateFailure::other("更新の状態を読めません"))
}

// 公開鍵が無いビルド（鍵を作る前）と開発中は、入れ替えられないので確かめない
fn can_update(app: &AppHandle) -> bool {
    let has_public_key = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|key| key.as_str())
        .is_some_and(|key| !key.is_empty());
    has_public_key && !cfg!(debug_assertions)
}

#[tauri::command]
pub async fn check_update(app: AppHandle, window: WebviewWindow, state: State<'_, AppUpdate>) -> Result<UpdateCheck, UpdateFailure> {
    require_main(&window)?;
    if !can_update(&app) {
        return Err(UpdateFailure::other("このアプリは、更新に対応していません"));
    }
    let mut update = app.updater_builder().timeout(CHECK_TIMEOUT).build()?.check().await?;
    if let Some(update) = &mut update {
        update.timeout = Some(DOWNLOAD_TIMEOUT);
    }
    let new_version = update.as_ref().map(|update| update.version.clone());
    lock(&state)?.update = update;
    Ok(UpdateCheck { current_version: app.package_info().version.to_string(), new_version })
}

// 落として、署名を確かめる。まだ入れ替えない。on_progress には、進み具合（%）を、変わったときだけ送る
#[tauri::command]
pub async fn download_update(window: WebviewWindow, state: State<'_, AppUpdate>, on_progress: Channel<u8>) -> Result<(), UpdateFailure> {
    require_main(&window)?;
    let executable = std::env::current_exe().map_err(Error::from)?;
    if is_translocated(&executable) {
        return Err(UpdateFailure { kind: FailureKind::NotInstalled, detail: executable.display().to_string() });
    }
    let task = {
        let mut pending = lock(&state)?;
        let update = pending.update.clone().ok_or_else(|| UpdateFailure::other("新しいバージョンがありません"))?;
        stop_download(&mut pending);
        let task = tauri::async_runtime::spawn(download(update, on_progress));
        pending.download = Some(task.inner().abort_handle());
        task
    };
    let downloaded = task.await.map_err(|_| UpdateFailure::other("ダウンロードをやめました"))??;
    let mut pending = lock(&state)?;
    pending.download = None;
    pending.downloaded = Some(downloaded);
    Ok(())
}

// 落としている途中のものを止め、落とし終えたものも捨てる
#[tauri::command]
pub fn cancel_update_download(window: WebviewWindow, state: State<'_, AppUpdate>) -> Result<(), UpdateFailure> {
    require_main(&window)?;
    stop_download(&mut *lock(&state)?);
    Ok(())
}

fn stop_download(pending: &mut Pending) {
    if let Some(download) = pending.download.take() {
        download.abort();
    }
    pending.downloaded = None;
}

async fn download(update: Update, on_progress: Channel<u8>) -> Result<(Update, Vec<u8>), UpdateFailure> {
    let mut received: u64 = 0;
    let mut last_percent = None;
    let bytes = update
        .download(
            |length, total| {
                received += length as u64;
                let Some(total) = total.filter(|total| *total > 0) else { return };
                let percent = (received * 100 / total).min(100) as u8;
                if last_percent == Some(percent) {
                    return;
                }
                last_percent = Some(percent);
                if let Err(error) = on_progress.send(percent) {
                    eprintln!("更新の進み具合を画面へ送れない: {error}");
                }
            },
            || {},
        )
        .await?;
    Ok((update, bytes))
}

// 落としてあるものに、アプリを入れ替える。動いているアプリは、開き直すまで前のバージョンのまま
#[tauri::command]
pub async fn install_update(window: WebviewWindow, state: State<'_, AppUpdate>) -> Result<(), UpdateFailure> {
    require_main(&window)?;
    let (update, bytes) = lock(&state)?.downloaded.take().ok_or_else(|| UpdateFailure::other("新しいバージョンを落としていません"))?;
    update.install(bytes)?;
    Ok(())
}

// アプリを開き直す。ウインドウを閉じる要求も終了の要求も通らないので、画面が帳簿の保存を終えてから呼ぶ
#[tauri::command]
pub fn restart_app(app: AppHandle, window: WebviewWindow) -> Result<(), UpdateFailure> {
    require_main(&window)?;
    app.restart()
}
