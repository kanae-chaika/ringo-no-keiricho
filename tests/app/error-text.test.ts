import { describe, expect, it } from 'vitest'
import {
  describeBookFileReadFailure,
  describeOpenFailure,
  describeOutputFailure,
  describeReadFailure,
  describeWindowFailure,
  SettingsIoError,
} from '../../src/stores/errorText'

describe('帳簿を開くときの理由', () => {
  const permission = '帳簿を開く許可がありません。帳簿のアクセス権を確かめてください。'
  const blocked = 'Mac の設定で、帳簿を開く許可がありません。「システム設定」の「プライバシーとセキュリティ」を確かめてください。'
  const missing = '帳簿が見つかりません。移動したり名前を変えたりした場合は「帳簿を選ぶ」から選び直してください。'
  const disk = '帳簿のあるディスクを読めません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。'
  it.each([
    [1, blocked], [13, permission], [2, missing],
    [5, disk], [6, disk], [19, disk], [60, disk],
  ])('開く失敗の番号 %i を案内に変える', (code, reason) => {
    expect(describeOpenFailure(new Error(`Read error (os error ${code})`))).toBe(reason)
  })

  it('帳簿の中のファイルが無い場合はファイルを案内する', () => {
    expect(describeBookFileReadFailure('No such file (os error 2)', '/架空/帳簿.keiricho/office.json'))
      .toBe('ファイルが見つかりません。移動したり名前を変えたりした場合は選び直してください。')
  })

  it.each([1, 13])('設定の入出力が拒否されたときは操作を区別する（番号 %i）', (code) => {
    const permission = `Read or write error (os error ${code})`
    expect(describeOpenFailure(new SettingsIoError('read', permission)))
      .toBe('設定を読む許可がありません。設定ファイルのアクセス権を確かめてください。')
    expect(describeOpenFailure(new SettingsIoError('write', permission)))
      .toBe('設定を書き込む許可がありません。設定ファイルのアクセス権を確かめてください。')
  })

  it.each(['架空の読み取りの失敗', '場所を確かめられません（/架空/(os error 13)/見本.keiricho）'])(
    '末尾に既知の番号が無い開く失敗に詳細を付ける（%s）', (error) => {
      expect(describeOpenFailure(error)).toBe(`帳簿を開けません。エラーの内容: ${error}`)
    },
  )
})

describe('書き出しと取り込み元の失敗の理由', () => {
  it.each([
    [1, 'ファイルに書き込む許可がありません。ファイルのアクセス権とロックを確かめてください。'],
    [13, 'ファイルに書き込む許可がありません。ファイルのアクセス権とロックを確かめてください。'],
    [2, '保存先が、元の場所に見つかりません。移動したり名前を変えたりした場合は元に戻してください。外付けのディスクにあるときは、つなぎ直してください。'],
    [5, '保存先のディスクを読み書きできません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。'],
    [28, '保存先のディスクの空き容量が足りません。いらないファイルを消して空きを増やすと、保存できます。'],
    [30, '保存先のディスクが、読み出し専用になっています。書き込めるようにすると、保存できます。'],
  ])('書き出し失敗の番号 %i を案内に変える', (code, reason) => {
    expect(describeOutputFailure(`Write error (os error ${code})`, 'csv')).toBe(reason)
  })

  it.each([
    [2, 'ファイルが見つかりません。移動したり名前を変えたりした場合は選び直してください。'],
    [13, 'ファイルを開く許可がありません。ファイルのアクセス権を確かめてください。'],
    [5, 'ファイルのあるディスクを読めません。外付けのディスクやネットワークの場所のときは、つなぎ直してください。'],
  ])('読み込み失敗の番号 %i を案内に変える', (code, reason) => {
    expect(describeReadFailure(`Read error (os error ${code})`)).toBe(reason)
  })

  it('番号の無い失敗には詳細を付け、帳簿内の書き出し拒否はその理由を使う', () => {
    expect(describeReadFailure('架空の読み込みの失敗')).toBe('エラーの内容: 架空の読み込みの失敗')
    expect(describeOutputFailure('架空の書き出しの失敗', 'pdf')).toBe('エラーの内容: 架空の書き出しの失敗')
    const refusal = '帳簿の中には書き出せません: /架空/帳簿.keiricho/表.csv'
    expect(describeOutputFailure(refusal, 'csv')).toBe(refusal)
  })

  it.each([
    ['一時ファイルを作れません', 'csv'],
    ['一時ファイルに書けません', 'csv'],
    ['一時ファイルをディスクへ書き出せません', 'csv'],
    ['ファイルを差し替えられません', 'csv'],
    ['一時ファイルを作れません', 'pdf'],
  ] as const)('書き出し失敗「%s」で最終出力先を1回だけ表示する（%s）', (message, kind) => {
    const path = `/架空/表.${kind}`
    expect(describeOutputFailure(`${message}（${path}）: Permission denied (os error 13)`, kind))
      .toBe(`ファイルに書き込む許可がありません。ファイルのアクセス権とロックを確かめてください。 場所: ${path}`)
  })
})

it('別ウインドウから受け取った表示用の理由を変換し直さない', () => {
  const message = describeOpenFailure('Unknown failure (os error 999)')
  expect(describeWindowFailure(new Error(message))).toBe(message)
})
