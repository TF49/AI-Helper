// 把连接检查的失败结果翻成一句用户能照着做的话，显示在首页卡片上
export function friendlyTestFailure(result: {
  message?: string | null;
  statusCode?: number | null;
}): string {
  const code = result.statusCode ?? null;
  const message = (result.message ?? "").trim();
  const lower = message.toLowerCase();
  if (code === 401 || code === 403 || /invalid.*(key|token)|unauthorized|无效的令牌|令牌/.test(lower)) {
    return "密钥无效或没有权限，原来的设置没有变。请重新登录账号后再试";
  }
  if (code === 402 || /余额|quota|insufficient|balance/.test(lower)) {
    return "账户余额不足，原来的设置没有变。充值后再试";
  }
  if (code === 404 || /model.*(not found|does not exist)|no available channel|无可用渠道|模型不存在/.test(lower)) {
    return "这个模型在当前分组里用不了，原来的设置没有变";
  }
  if (code === 429) {
    return "请求太频繁，服务器暂时限流了，原来的设置没有变。过一会儿再试";
  }
  if (code !== null && code >= 500) {
    return "服务器暂时出错，原来的设置没有变。过几分钟再试";
  }
  // 网络层错误已由应用分好类，第一句就是给用户看的
  for (const prefix of ["请求超时", "找不到服务器", "安全连接失败", "服务器拒绝连接", "连接被中断", "代理连接失败", "网络连接失败"]) {
    if (message.startsWith(prefix)) {
      return `${message.split("。")[0]}，原来的设置没有变`;
    }
  }
  return "模型暂时连不上，原来的设置没有变";
}
