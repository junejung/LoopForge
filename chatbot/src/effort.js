import { lfT } from "./i18n.js";
const levels = {
  none: { label: lfT("关闭", "Off"), icon: "sparkles", detail: lfT("不使用额外推理。", "No extra reasoning.") },
  thinking: { label: lfT("开启", "On"), icon: "brain", detail: lfT("开启思考模式。", "Turns on thinking mode.") },
  minimal: { label: lfT("最低", "Minimal"), icon: "effort-low", detail: lfT("只做最少推理，优先尽快返回。", "Reasons as little as possible and answers as fast as it can.") },
  low: { label: lfT("低", "Low"), icon: "effort-low", detail: lfT("优先响应速度，适合简单问题。", "Favors speed; good for simple questions.") },
  medium: { label: lfT("中", "Medium"), icon: "effort-medium", detail: lfT("兼顾响应速度与推理深度。", "Balances speed and depth of reasoning.") },
  high: { label: lfT("高", "High"), icon: "brain", detail: lfT("更充分地推理，适合复杂问题。", "Reasons more thoroughly; good for complex questions.") },
  xhigh: { label: lfT("更高", "Higher"), icon: "search", detail: lfT("投入更多推理时间，适合困难任务。", "Spends more time reasoning; good for hard tasks.") },
  max: { label: lfT("最高", "Maximum"), icon: "effort-max", detail: lfT("使用模型支持的最高思考强度，耗时可能更长。", "Uses the highest reasoning effort the model supports; it may take longer.") },
  ultra: { label: lfT("极致", "Ultra"), icon: "effort-max", detail: lfT("使用极致推理强度，耗时可能更长。", "Uses ultra reasoning effort; it may take longer.") },
  ultracode: { label: lfT("极致", "Ultra"), icon: "effort-max", detail: lfT("使用模型的 ultracode 思考强度，耗时可能更长。", "Uses the model's ultracode reasoning effort; it may take longer.") },
};

export function modelEffort(model, value) {
  return model?.efforts?.includes(value) ? value : "";
}

export function knownEffort(value) {
  return typeof value === "string" && Object.hasOwn(levels, value) ? value : "";
}

export function effortOptions(model) {
  return [
    { id: "", label: lfT("默认", "Default"), icon: "sparkles", detail: lfT("使用当前模型的默认思考强度。", "Uses the current model's default reasoning effort.") },
    ...(model?.efforts || []).filter(knownEffort).map((id) => ({ id, ...levels[id] })),
  ];
}
