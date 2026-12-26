// 把接口测试的失败结果翻成一句用户能照着做的话，并指出下一步该点什么，显示在首页卡片上。
// 测试只发请求、不写配置，所以每句话都说明已保存的设置不受影响

/** 失败后除了「重试」之外，最该做的那一步 */
export type FailureFix = "topup" | "reconfigure" | "change-model";

export interface TestFailure {
  text: string;
  /** 没有比「重试」更合适的动作时为空 */
  fix?: FailureFix;
}

export const FAILURE_FIX_LABELS: Record<FailureFix, string> = {
  topup: "去充值",
  reconfigure: "重新配置",
  "change-model": "换个模型",
};

export function classifyTestFailure(result: {
  message?: string | null;
  statusCode?: number | null;
  /** 服务器返回的错误正文（已脱敏）。用于分类，不在卡片上复述。 */
  detail?: string | null;
}): TestFailure {
  const code = result.statusCode ?? null;
  const message = (result.message ?? "").trim();
  const lower = `${message} ${result.detail ?? ""}`.toLowerCase();
  if (/没有有效订阅|subscription_not_found|no active subscription found for this group/.test(lower)) {
    return { text: "密钥所属分组没有有效订阅。请检查分组或更换密钥后重试，已保存的设置不受影响" };
  }
  if (/凭据来源未知|密钥尚未获准用于当前节点/.test(message)) {
    return { text: "这个密钥尚未确认用于当前服务地址。请在高级设置中核对地址，并在密钥输入处确认后再试" };
  }
  if (/受管 key 不得发往未授权目标/i.test(message)) {
    return { text: "当前服务地址不能使用这把账号密钥。请在高级设置中核对服务地址和密钥" };
  }
  if (message === "请在 WorkBuddy 中验证自定义协议") return { text: message };
  // 有些模型只接受软件本身发来的请求（例如只认 Claude Code）。这里测不通不代表软件里用不了，
  // 而且服务器是用 403 拒绝的，不先识别出来就会被当成密钥失效，让用户白白重新配置
  if (
    /只接受[^。]*客户端|(?:only accepts? requests? from|accepts? requests? only from) (?:the )?(?:clients?|claude code)/.test(lower)
  ) {
    return {
      text: "这个模型只接受软件本身发来的请求，在这里测不了。已保存的设置不受影响，请直接在软件里试",
    };
  }
  // 余额不足有时也以 401 / 403 返回，先按文字判断，免得让用户白白重新配置
  if (
    code === 402 ||
    /余额不足|余额已[用耗]尽|额度不足|额度已[用耗]尽|insufficient[_ ](?:quota|balance|credit|funds)|(?:quota|balance|credits?) (?:is )?(?:exhausted|depleted|insufficient)|out of credits/.test(lower)
  ) {
    return { text: "账户余额不足，已保存的设置不受影响。充值后再试", fix: "topup" };
  }
  if (
    code === 401 ||
    code === 403 ||
    /invalid.{0,20}(key|token)|unauthorized|无效的令牌|令牌(?:无效|已过期)/.test(lower)
  ) {
    // 模型接口的拒绝不影响 Bob 账号的登录状态。
    return {
      text: "接口拒绝了这把密钥，或当前账号没有使用这个模型的权限。已保存的设置不受影响，请核对密钥和模型权限",
      fix: "reconfigure",
    };
  }
  if (
    code === 404 ||
    /model.*(not found|does not exist)|no available channel|无可用渠道|模型不存在|模型不在 key 当前分组中|没有可测试的模型/.test(
      lower,
    )
  ) {
    return {
      text: "这个模型现在用不了，已保存的设置不受影响。换一个模型再试",
      fix: "change-model",
    };
  }
  if (code === 429) {
    return {
      text: "请求太频繁，服务器暂时限流了，已保存的设置不受影响。过一会儿再试",
    };
  }
  if (code !== null && code >= 500) {
    return { text: "服务器暂时出错，已保存的设置不受影响。过几分钟再试" };
  }
  // 网络层错误已由应用分好类，第一句就是给用户看的
  for (const prefix of [
    "请求超时",
    "找不到服务器",
    "安全连接失败",
    "服务器拒绝连接",
    "连接被中断",
    "代理连接失败",
    "网络连接失败",
  ]) {
    if (message.startsWith(prefix)) {
      return { text: `${message.split("。")[0]}，已保存的设置不受影响` };
    }
  }
  return { text: "模型暂时连不上，已保存的设置不受影响" };
}

export function friendlyTestFailure(result: {
  message?: string | null;
  statusCode?: number | null;
  detail?: string | null;
}): string {
  return classifyTestFailure(result).text;
}
