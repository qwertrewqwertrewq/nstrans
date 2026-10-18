/** Japanese → Chinese dictionary eligibility, not an OCR/translation filter.
 * English subtitles and counters may still be translated, but are not reusable
 * game terminology. Keep valid mixed labels such as DIYレシピ and Han OCR aliases.
 */
export function hasJapaneseDictionaryText(source: string) {
  if (typeof source !== 'string') return false
  const normalizedSource = source.normalize('NFKC').trim()
  const sourceCharacters = [...normalizedSource.replace(/\s/gu, '')]
  const japanese = sourceCharacters.filter((char) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]/u.test(char)).length
  const other = sourceCharacters.filter((char) => /[\p{Script=Latin}\p{N}]/u.test(char)).length
  return japanese > 0 && japanese >= other && !/^\p{N}/u.test(normalizedSource)
}

export function isReusableDictionaryPair(source: string, target: string) {
  if (typeof source !== 'string' || typeof target !== 'string') return false
  const normalizedSource = source.normalize('NFKC').trim()
  const normalizedTarget = target.normalize('NFKC').trim()
  return [...normalizedSource.replace(/\s/gu, '')].length <= 32
    && [...normalizedTarget.replace(/\s/gu, '')].length <= 64
    && hasJapaneseDictionaryText(normalizedSource)
    && !/[\n\r\p{P}\p{S}\p{C}]/u.test(normalizedSource + normalizedTarget)
    && /\p{Script=Han}/u.test(normalizedTarget)
    && !/[\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(normalizedTarget)
}
