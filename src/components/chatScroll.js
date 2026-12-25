/**
 * 聊天消息列表滚动跟随判断。
 * 只有用户停留在底部附近时才自动跟随流式输出，上拉阅读历史时不被拉回底部。
 */
export const BOTTOM_THRESHOLD = 60

/**
 * 判断滚动容器是否处于底部附近。
 * @param {{scrollHeight: number, scrollTop: number, clientHeight: number}} el
 * @param {number} threshold 距底部的容差像素
 * @returns {boolean}
 */
export function shouldFollowBottom(el, threshold = BOTTOM_THRESHOLD) {
  if (!el) return true
  return el.scrollHeight - el.scrollTop - el.clientHeight <= threshold
}
