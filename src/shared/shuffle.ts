/**
 * Fisher-Yates 原地洗牌（支持注入确定性 PRNG）。
 */
export function shuffleInPlace<T>(array: T[], random: () => number = Math.random): T[] {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    const temp = array[i]!
    array[i] = array[j]!
    array[j] = temp
  }
  return array
}

/**
 * 返回洗牌后的新数组，不修改原数组。
 */
export function shuffleArray<T>(list: readonly T[], random: () => number = Math.random): T[] {
  return shuffleInPlace([...list], random)
}
