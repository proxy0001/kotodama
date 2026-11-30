// Scripted tutor for local UI testing without an API key (CLAUDE_MODEL=mock).
// Walks through one full session: plan → 4 probes → result → teach → check → speak → write → end.
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";

const HUMAN = new Set(["present_quiz", "speak_task", "write_task", "ask_open"]);

const kanaQ = (id: string, ch: string, choices: string[], ans: number) => ({
  format: "K0",
  purpose: "probe",
  item_ids: [id],
  instruction_zh: "這個假名怎麼唸？",
  stem: [{ t: ch, u: true }],
  choices,
  answer_index: ans,
  explanation_zh: "",
});

const QUIZZES = [
  kanaQ("k.h.し", "し", ["shi", "tsu", "chi", "su"], 0),
  kanaQ("k.h.や", "や", ["yu", "ya", "yo", "wa"], 1),
  {
    format: "G1",
    purpose: "probe",
    item_ids: ["g.ni-existence"],
    instruction_zh: "選出正確的助詞",
    mondai: "もんだい１",
    instruction_jp: "（　）に 何を 入れますか。１・２・３・４から いちばん いい ものを 一つ えらんで ください。",
    stem: [{ t: "つくえの うえ" }, { t: "＿＿", u: true }, { t: " ほんが あります。" }],
    choices: ["に", "で", "を", "へ"],
    answer_index: 0,
    explanation_zh: "存在的地點用「に」。",
  },
  {
    format: "L4",
    purpose: "probe",
    item_ids: ["v.すみません.すみません"],
    instruction_zh: "聽一句話，選出最自然的回應",
    audio_jp: "ありがとうございます。",
    stem: [{ t: "（聽音檔）" }],
    choices: ["どういたしまして。", "いただきます。", "おやすみなさい。"],
    answer_index: 0,
    explanation_zh: "被道謝時回「どういたしまして」。",
  },
  {
    format: "G2",
    purpose: "check",
    item_ids: ["g.ni-existence"],
    instruction_zh: "排出正確的句子，★ 放哪個？",
    stem: [{ t: "へやに" }, { t: "＿＿ ＿＿ ★ ＿＿" }],
    choices: ["が", "ねこ", "います", "くろい"],
    answer_index: 0,
    answer_order: [3, 1, 0, 2],
    explanation_zh: "くろい ねこ が います：形容詞在名詞前，が 跟在名詞後。",
  },
];

let n = 0;
const id = () => `mock-${Date.now()}-${n++}`;

function chunks(text: string | null, tool?: { name: string; input: unknown }) {
  const out: any[] = [];
  if (text) {
    const tid = id();
    out.push({ type: "text-start", id: tid });
    for (const piece of text.match(/.{1,6}/gs) ?? []) out.push({ type: "text-delta", id: tid, delta: piece });
    out.push({ type: "text-end", id: tid });
  }
  if (tool) out.push({ type: "tool-call", toolCallId: id(), toolName: tool.name, input: JSON.stringify(tool.input) });
  out.push({
    type: "finish",
    finishReason: { unified: tool ? "tool-calls" : "stop", raw: undefined },
    usage: { inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 0, text: 0, reasoning: undefined } },
  });
  return out;
}

function next(prompt: any[]): any[] {
  const toolResults = prompt.flatMap((m) => (m.role === "tool" ? m.content : [])).filter((c: any) => c.type === "tool-result");
  const human = toolResults.filter((r: any) => HUMAN.has(r.toolName)).length;
  const lastResult = toolResults[toolResults.length - 1];
  const last = prompt[prompt.length - 1];
  const lastTool = last?.role === "tool" ? last.content[last.content.length - 1]?.toolName : null;

  if (!lastTool) {
    if (toolResults.length === 0) return chunks("歡迎！我們先考再教 🙂", { name: "show_today_plan", input: { message_zh: "今天先用 4 題看看你的程度，答題時記得選把握度。" } });
    return chunks("好問題！（mock 模式：真正的老師會在這裡回答你）");
  }
  switch (lastTool) {
    case "show_today_plan":
      return chunks(null, { name: "present_quiz", input: QUIZZES[0] });
    case "play_audio":
      return chunks("你聽到哪個假名？", {
        name: "ask_open",
        input: { prompt_zh: "剛剛聽到的是哪個假名？用說的或打字都可以", answer_mode: "either", item_ids: ["k.h.や"] },
      });
    case "ask_open": {
      const said = String((lastResult?.output as any)?.value?.text ?? (lastResult?.output as any)?.text ?? "");
      return chunks(said.includes("や") ? "對！是「や」。" : "是「や」喔。", {
        name: "log_practice",
        input: { item_ids: ["k.h.や"], skill: "choukai", result: said.includes("や") ? "correct" : "wrong", prompt_zh: "聽音說出假名", answer: said },
      });
    }
    case "log_practice":
      return chunks("下一題。", { name: "present_quiz", input: QUIZZES[2] }); // exam-style (もんだい + instruction_jp)
    case "show_probe_result":
      return chunks(null, {
        name: "plan_teaching",
        input: {
          concept_zh: "存在句的地點用「に」",
          item_ids: ["g.ni-existence"],
          evidence_zh: "（mock）試考時存在句的助詞沒有把握",
          next_question: { form: "open", idea_zh: "桌上有書，日文怎麼說？", why_zh: "看他會不會自己用に" },
          teach_points_zh: ["場所 に N が あります／います"],
          examples: ["つくえの うえに ほんが あります。"],
          extend_to: [{ item_id: "g.de-place", idea_zh: "對比：動作地點用で" }],
          check_zh: "最後用重組題確認",
        },
      });
    case "plan_teaching":
      return chunks("今天就搞懂「に」表示存在的地點。", {
        name: "show_grammar_card",
        input: {
          item_id: "g.ni-existence",
          pattern: "場所 に N が あります／います",
          meaning_zh: "在某地有某物／某人",
          formation: ["場所 + に + 物 + が + あります", "場所 + に + 人 + が + います"],
          examples: [
            { jp: [{ t: "机", r: "つくえ" }, { t: "の 上", r: undefined }, { t: "に ほんが あります。" }], zh: "桌上有書。" },
            { jp: [{ t: "こうえんに こどもが います。" }], zh: "公園裡有小孩。" },
          ],
          pitfalls_zh: ["存在地點不能用「で」"],
        },
      });
    case "show_grammar_card":
      return chunks("換個方式考你：", { name: "present_quiz", input: QUIZZES[4] });
    case "end_session":
      return chunks("今天到這裡，去喝杯茶吧 🍵");
  }
  if (HUMAN.has(lastTool)) {
    // after the first quiz: listen + answer freely (exercises play_audio / ask_open / log_practice)
    // human results so far: quiz0 (1) → [play_audio, ask_open (2), log_practice] → quiz1 (3) → quiz3 (4) → probe result
    if (human === 1) return chunks("換個方式，用聽的：", { name: "play_audio", input: { jp: [{ t: "や" }], zh: "ya" } });
    if (human === 3) return chunks(null, { name: "present_quiz", input: QUIZZES[3] });
    if (human === 4) return chunks("試探結束！", { name: "show_probe_result", input: {} });
    if (human === 5)
      return chunks("開口說說看：", {
        name: "speak_task",
        input: { item_ids: ["g.ni-existence"], prompt_zh: "跟著唸", mode: "shadow", target: [{ t: "へやに ねこが います。" }] },
      });
    if (human === 6)
      return chunks(null, { name: "write_task", input: { item_ids: ["v.すみません.すみません"], prompt_zh: "用平假名寫出：謝謝（ありがとう）", accept: ["ありがとう"] } });
    return chunks(null, {
      name: "end_session",
      input: { summary_zh: "「に」的存在用法搞懂了！", notes: [{ kind: "strength", content_zh: "假名很熟", item_ids: [] }] },
    });
  }
  return chunks("（mock）");
}

export function mockModel() {
  return new MockLanguageModelV4({
    doStream: async (opts: any) => ({
      stream: simulateReadableStream({ chunks: next(opts.prompt), chunkDelayInMs: 15 }),
    }),
  });
}
