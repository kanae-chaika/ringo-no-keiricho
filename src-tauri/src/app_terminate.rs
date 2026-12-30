// macOS のアプリの終了の要求（Dock の「終了」・ログアウト・再起動・ほかのアプリからの終了。NSApplication の terminate:）で、画面が入力中の行を保存してから終わる。
// tao のアプリのデリゲート（TaoAppDelegateParent）は applicationShouldTerminate: を持たないので、起動時に足す。
// 足したメソッドは NSTerminateLater を返して画面へ要求を送り、画面の返事（reply_terminate）か時間切れで replyToApplicationShouldTerminate: を呼ぶ。
// NSTerminateCancel を返して自分で閉じる形は使わない（ログアウト・再起動のときに、システムの終了を止めてしまうため）。
// メニューの「終了」と ⌘Q は、quit_menu.rs の経路のまま（ウインドウを閉じて終わるので、ここは通らない）。
use std::ffi::CStr;
use std::mem;
use std::sync::{Mutex, OnceLock};
use std::thread;

use objc2::ffi::class_addMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{MainThreadMarker, sel};
use objc2_app_kit::{NSApp, NSApplicationTerminateReply};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::book_windows::BookWindows;
use crate::terminate_wait::{Begin, REPLY_TIMEOUT, TerminateWait};

// 画面へ送る、終了の要求のイベント。payload は要求の番号（src/storage/tauriStorage.ts の TERMINATE_REQUESTED_EVENT と同じ名前）
const TERMINATE_REQUESTED_EVENT: &str = "terminate-requested";
const DELEGATE_CLASS_NAME: &CStr = c"TaoAppDelegateParent";
// applicationShouldTerminate: の型の文字列。返り値 NSApplicationTerminateReply（NSUInteger = Q）、self（@）、_cmd（:）、sender（@）
const SHOULD_TERMINATE_TYPES: &CStr = c"Q@:@";

type WaitState = Mutex<TerminateWait>;

// 足したメソッド（AppKit から呼ばれる）から、イベントを送るのに使う
static APP: OnceLock<AppHandle> = OnceLock::new();

// setup から呼ぶ。デリゲートのクラスが見つからない・メソッドを足せないときは、理由を出すだけで、今の動き（保存せずに終わる）のままにする。
pub fn install(app: &AppHandle) {
    // reply_terminate が使うので、メソッドを足せないときも持たせる
    app.manage(WaitState::new(TerminateWait::new()));
    if APP.set(app.clone()).is_err() {
        eprintln!("終了の要求を受ける準備を、2回しようとした");
        return;
    }
    let Some(class) = AnyClass::get(DELEGATE_CLASS_NAME) else {
        eprintln!("アプリのデリゲートのクラスが見つからないので、終了の要求の前に保存できない");
        return;
    };
    let method: extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> NSApplicationTerminateReply = should_terminate;
    // 安全である理由: 関数ポインタの型を、objc2 の IMP の型（引数・返り値を消した関数ポインタ）に変えるだけで、呼び出しはしない。
    // 呼び出すのは Objective-C のランタイムで、そのときの引数・返り値は、下で登録する型の文字列（SHOULD_TERMINATE_TYPES）と should_terminate のシグネチャで一致する。
    let imp: Imp = unsafe { mem::transmute(method) };
    // 安全である理由: class は AnyClass::get で確かめた、登録済みのクラス。class_addMethod はクラスにメソッドを足すだけで、既にあるときは何もせず NO を返す。
    // 型の文字列は C の文字列（終わりの NUL がある）で、imp のシグネチャと一致する。AppKit はこのメソッドをメインスレッドから呼ぶ。
    let is_added = unsafe {
        class_addMethod(
            class as *const AnyClass as *mut AnyClass,
            sel!(applicationShouldTerminate:),
            imp,
            SHOULD_TERMINATE_TYPES.as_ptr(),
        )
    };
    if !is_added.as_bool() {
        eprintln!("アプリのデリゲートに applicationShouldTerminate: を足せないので、終了の要求の前に保存できない");
    }
}

// applicationShouldTerminate: の中身。panic させない（unwrap・expect を使わない）。返すのは TerminateLater か TerminateNow だけ。
extern "C-unwind" fn should_terminate(_this: *mut AnyObject, _cmd: Sel, _sender: *mut AnyObject) -> NSApplicationTerminateReply {
    let Some(app) = APP.get() else {
        return NSApplicationTerminateReply::TerminateNow;
    };
    // ウインドウが無ければ、保存する画面も無い
    if app.webview_windows().is_empty() {
        return NSApplicationTerminateReply::TerminateNow;
    }
    let Some(state) = app.try_state::<WaitState>() else {
        return NSApplicationTerminateReply::TerminateNow;
    };
    let Ok(mut wait) = state.lock() else {
        eprintln!("終了の要求の待ちの状態を読めないので、保存せずに終わる");
        return NSApplicationTerminateReply::TerminateNow;
    };
    let id = match wait.begin() {
        Begin::Started(id) => id,
        // 返事を1回にするため、要求は送り直さない
        Begin::AlreadyWaiting(_) => return NSApplicationTerminateReply::TerminateLater,
    };
    if let Err(error) = app.emit_to("main", TERMINATE_REQUESTED_EVENT, id) {
        eprintln!("画面へ終了の要求を送れないので、保存せずに終わる: {error}");
        // 待ちを解く（終わってよいの答えにする）
        wait.reply(id, true);
        return NSApplicationTerminateReply::TerminateNow;
    }
    drop(wait);
    let timeout_app = app.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(REPLY_TIMEOUT);
            let Some(state) = timeout_app.try_state::<WaitState>() else {
                return;
            };
            let Ok(mut wait) = state.lock() else {
                eprintln!("終了の要求の待ちの状態を読めないので、時間切れで終わる");
                answer_terminate(&timeout_app, true);
                return;
            };
            if !wait.is_waiting(id) {
                return;
            }
            // 出力の窓が開いている間は、画面からの返事に時間がかかる。
            let is_exporting = timeout_app
                .try_state::<Mutex<BookWindows>>()
                .is_some_and(|books| books.lock().is_ok_and(|books| books.has_exports()));
            if is_exporting {
                continue;
            }
            let answer = wait.time_out(id);
            drop(wait);
            if let Some(can_terminate) = answer {
                eprintln!("画面から終了の要求への返事が無いので、時間切れで終わる");
                answer_terminate(&timeout_app, can_terminate);
            }
            return;
        }
    });
    NSApplicationTerminateReply::TerminateLater
}

// 画面からの返事。待っている要求への返事なら、終わる・取りやめるを AppKit へ伝える。前の要求への遅れた返事は何もしない
#[tauri::command]
pub fn reply_terminate(app: AppHandle, wait: State<WaitState>, request_id: u64, can_terminate: bool) -> Result<(), String> {
    let answer = wait
        .lock()
        .map_err(|_| "終了の要求の待ちの状態を読めない".to_string())?
        .reply(request_id, can_terminate);
    if let Some(can_terminate) = answer {
        answer_terminate(&app, can_terminate);
    }
    Ok(())
}

fn answer_terminate(app: &AppHandle, can_terminate: bool) {
    let result = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            eprintln!("メインスレッドでないので、終了の要求に返事できない");
            return;
        };
        NSApp(mtm).replyToApplicationShouldTerminate(can_terminate);
    });
    if let Err(error) = result {
        eprintln!("終了の要求に返事できない: {error}");
    }
}
