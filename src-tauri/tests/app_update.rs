// アプリの更新の、入れ替えられない場所の見分けと、失敗の種類。落とす・入れ替えるのは、実機で確かめる。
use std::io::ErrorKind;
use std::path::Path;

use ringo_no_keiricho_lib::app_update::{FailureKind, failure_kind_of_io, is_translocated};
use ringo_no_keiricho_lib::update_menu::UPDATE_CHECK_REQUESTED_EVENT;

#[test]
fn only_a_translocated_app_is_refused() {
    assert!(is_translocated(Path::new("/private/var/folders/xx/T/AppTranslocation/0000/d/林檎の経理帳.app/Contents/MacOS/app")));
    assert!(!is_translocated(Path::new("/Applications/林檎の経理帳.app/Contents/MacOS/app")));
}

#[test]
fn read_only_place_is_not_installed() {
    assert_eq!(failure_kind_of_io(ErrorKind::ReadOnlyFilesystem), FailureKind::NotInstalled);
    assert_eq!(failure_kind_of_io(ErrorKind::PermissionDenied), FailureKind::Permission);
    assert_eq!(failure_kind_of_io(ErrorKind::StorageFull), FailureKind::Other);
}

#[test]
fn event_name_matches_screen() {
    assert_eq!(UPDATE_CHECK_REQUESTED_EVENT, "update-check-requested");
}
