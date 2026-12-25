import { type Account, Provider } from "../../model/threads"

export const planNames: Readonly<Record<Provider, { readonly name: string; readonly tool: string; readonly install: string }>> = {
  claude: { name: "Claude", tool: "Claude Code", install: "https://claude.com/product/claude-code" },
  codex: { name: "ChatGPT", tool: "Codex", install: "https://developers.openai.com/codex/cli" },
}

/** Asks for the plans that aren't connected, or for none. A plan whose agent hasn't answered yet isn't asked for. */
export const connectWords = (plans: Partial<Record<Provider, Account["state"]>>) => {
  const without = Provider.literals.filter((provider) => plans[provider] !== undefined && plans[provider] !== "connected").map((provider) => planNames[provider].name)
  return without.length === 0 ? [] : [`Connect your ${without.join(" and ")} ${without.length === 1 ? "plan" : "plans"}`]
}
