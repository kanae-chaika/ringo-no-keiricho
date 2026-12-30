use ringo_no_keiricho_lib::book_windows::BookWindows;

#[test]
fn reservation_moves_and_ends_with_window() {
    let mut books = BookWindows::default();
    let key = "2025.json".to_string();
    assert!(books.can_set_split("main".into(), Some(key.clone())));
    assert!(
        books
            .reserve("main", key.clone(), "a".into(), false)
            .is_none()
    );
    let (label, mut completion) = books
        .reserve("main", key.clone(), "b".into(), true)
        .unwrap();
    assert_eq!(books.places().len(), 2);
    assert!(!books.can_set_split("main".into(), Some(key.clone())));
    assert_eq!(books.take(&label).as_deref(), Some("b"));
    assert_eq!(books.take(&label), None);
    assert!(books.complete("book-2", None).is_err());
    books.complete(&label, None).unwrap();
    assert_eq!(completion.try_recv(), Ok(Ok(())));
    assert_eq!(
        books.places(),
        vec![(label.clone(), key.clone(), true, true)]
    );
    assert!(books.can_set_split(label.clone(), Some("2024.json".into())));
    books.remove(&label);
    assert!(books.places().is_empty());
    assert!(books.can_set_split("main".into(), Some(key)));
}

#[test]
fn failed_transfer_keeps_split_until_retry() {
    let mut books = BookWindows::default();
    let key = "2025.json".to_string();
    assert!(books.can_set_split("main".into(), Some(key.clone())));
    for is_destroyed in [false, true] {
        let (label, mut completion) = books
            .reserve("main", key.clone(), "state".into(), true)
            .unwrap();
        assert!(
            books
                .reserve("main", key.clone(), "second".into(), true)
                .is_none()
        );
        assert!(!books.can_set_split("main".into(), None));
        books.take(&label);
        if is_destroyed {
            books.remove(&label);
            assert!(completion.try_recv().is_err());
        } else {
            assert!(books.complete(&label, Some("読込失敗".into())).is_err());
            assert_eq!(completion.try_recv(), Ok(Err("読込失敗".into())));
        }
        assert_eq!(
            books.places(),
            vec![("main".into(), key.clone(), false, true)]
        );
    }
}

#[test]
fn reservation_precedes_receiver_registration() {
    let mut books = BookWindows::default();
    let key = "2026.json".to_string();
    let (label, mut completion) = books
        .reserve("main", key.clone(), "request".into(), false)
        .unwrap();
    assert_eq!(
        books.places(),
        vec![(label.clone(), key.clone(), true, false)]
    );
    assert!(
        books
            .reserve("main", key.clone(), "second".into(), false)
            .is_none()
    );
    books.take(&label);
    assert!(!books.places()[0].3);
    assert!(completion.try_recv().is_err());
    books.complete(&label, None).unwrap();
    assert_eq!(completion.try_recv(), Ok(Ok(())));
    assert_eq!(books.places(), vec![(label.clone(), key, true, true)]);
    books.remove(&label);
    assert!(books.complete(&label, None).is_err());
    assert!(books.places().is_empty());

    let (label, mut completion) = books
        .reserve("main", "2026.json".into(), "request".into(), false)
        .unwrap();
    assert!(books.complete(&label, Some("読込失敗".into())).is_err());
    assert_eq!(completion.try_recv(), Ok(Err("読込失敗".into())));
    assert!(books.places().is_empty());
}

#[test]
fn exports_keep_termination_waiting_only_while_child_exists() {
    let mut books = BookWindows::default();
    let (label, _completion) = books
        .reserve("main", "2026.json".into(), "request".into(), false)
        .unwrap();
    books.take(&label);
    books.complete(&label, None).unwrap();

    books.start_export("main");
    assert!(!books.has_exports());
    books.start_export(&label);
    books.start_export(&label);
    books.finish_export(&label);
    assert!(books.has_exports());
    books.finish_export(&label);
    assert!(!books.has_exports());

    books.start_export(&label);
    books.remove(&label);
    assert!(!books.has_exports());
    books.finish_export(&label);
    assert!(!books.has_exports());
}
