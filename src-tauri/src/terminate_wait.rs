// アプリの終了の要求への返事を待つ状態（src/app_terminate.rs が使う）。AppKit に触れない部分だけをここに置き、どの OS でもビルドしてテストする。
// 返事になるのは、待っている要求の番号への返事か時間切れだけで、要求ごとに1回だけ。
// 番号を照合するのは、時間切れのあとに前の要求への返事が遅れて届いたとき、それを次の要求の返事にしない（保存の前に終わらない）ため。
use std::time::Duration;

// 画面から返事が無いまま、この時間が過ぎたら終わる（画面が固まっていても、終了やログアウトを止めたままにしない）。
// 保存は一時ファイルに書いてから差し替えるので、時間切れで終わってもファイルは壊れない
pub const REPLY_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Begin {
    // 新しい要求として待ち始めた。画面へ要求を送る
    Started(u64),
    // 既にこの番号の要求を待っている。画面へは送り直さない（返事を1回にするため）
    AlreadyWaiting(u64),
}

#[derive(Debug, Default)]
pub struct TerminateWait {
    last_id: u64,
    waiting: Option<u64>,
}

impl TerminateWait {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn begin(&mut self) -> Begin {
        if let Some(id) = self.waiting {
            return Begin::AlreadyWaiting(id);
        }
        self.last_id += 1;
        self.waiting = Some(self.last_id);
        Begin::Started(self.last_id)
    }

    // 画面からの返事。待っている要求の番号なら待ちを解き、答え（終わってよいか）を返す。それ以外は None
    pub fn reply(&mut self, id: u64, can_terminate: bool) -> Option<bool> {
        self.finish(id).then_some(can_terminate)
    }

    // 返事が無いまま時間が過ぎた。待っている要求の番号なら待ちを解き、終わってよい（Some(true)）を返す。それ以外は None
    pub fn time_out(&mut self, id: u64) -> Option<bool> {
        self.finish(id).then_some(true)
    }

    pub fn is_waiting(&self, id: u64) -> bool {
        self.waiting == Some(id)
    }

    fn finish(&mut self, id: u64) -> bool {
        if !self.is_waiting(id) {
            return false;
        }
        self.waiting = None;
        true
    }
}
