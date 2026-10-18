import { expect, it } from 'vitest'
import { isReusableDictionaryPair } from './dictionaryEligibility'

it('rejects counters, English subtitles, button glyphs and mostly ASCII OCR noise', () => {
  for (const [source, target] of [['0','0'],['19216816320','19216816320'],['Goodeveninge','晚上好'],['English','英语'],['BGM','背景音乐'],['A','确定'],['0xル','x汉城'],['4オン','音'],['2マ00','2000'],['�','�'],['メニュー','Menu'],['設定','123'],['・スタンプ','图章']]) {
    expect(isReusableDictionaryPair(source, target), source).toBe(false)
  }
})

it('preserves Japanese names, short UI labels, mixed terms and Han OCR corrections', () => {
  for (const [source, target] of [['設定','设置'],['はい','是'],['たぬきち','狸克'],['DIYレシピ','DIY手册'],['DIYワーク','DIY工作'],['世儿夕','塞尔达'],['ポケット3','口袋三'],['ゾナウエネルギー','Zonai能源']]) {
    expect(isReusableDictionaryPair(source, target), source).toBe(true)
  }
})
