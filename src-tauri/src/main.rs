// Windows のリリース版で、余計なコンソールのウインドウを出さないため。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ringo_no_keiricho_lib::run()
}
