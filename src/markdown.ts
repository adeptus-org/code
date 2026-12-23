import { Lexer, type Token, type Tokens, type TokenizerExtension } from "marked"
import type { Page } from "@adeptus/core/web"

// Claude's replies are Markdown. They are parsed into tokens and drawn as elements, never as
// HTML: text is set as text, so raw HTML in a reply shows as written, and links keep only
// web and mail addresses.

type Node = Page.TemplateElement | string

// marked's Token union includes a generic token whose fields are `any`, so each text read
// goes through String to keep `any` out of the elements' types.

const safeHref = (href: string) => {
  if (!URL.canParse(href)) return undefined
  const { protocol } = new URL(href)
  return protocol === "https:" || protocol === "http:" || protocol === "mailto:" ? href : undefined
}

const inline = (ui: Page.TemplateUI, tokens: ReadonlyArray<Token> = []): Array<Node> =>
  tokens.map((token): Node => {
    switch (token.type) {
      case "strong":
        return ui.el("strong", {}, ...inline(ui, token.tokens))
      case "em":
        return ui.el("em", {}, ...inline(ui, token.tokens))
      case "del":
        return ui.el("del", {}, ...inline(ui, token.tokens))
      case "codespan":
        return ui.el("code", {}, String(token.text))
      case "br":
        return ui.el("br", {})
      case "link": {
        const href = safeHref(token.href)
        const text = inline(ui, token.tokens)
        return href ? ui.el("a", { href, target: "_blank", rel: "noopener noreferrer" }, ...text) : ui.el("span", {}, ...text)
      }
      // An image is shown as its description, so a reply can't make the browser fetch anything.
      case "image":
        return String(token.text)
      case "text":
        return "tokens" in token && token.tokens ? ui.el("span", {}, ...inline(ui, token.tokens)) : String(token.text)
      default:
        return "text" in token ? String(token.text) : token.raw
    }
  })

const block = (ui: Page.TemplateUI, token: Token): Node | undefined => {
  switch (token.type) {
    case "insight":
      return ui.el("aside", { class: "insight" }, ui.el("strong", {}, String(token.label)), ...blocks(ui, token.tokens ?? []))
    case "space":
      return undefined
    case "paragraph":
      return ui.el("p", {}, ...inline(ui, token.tokens))
    // A reply sits under the thread's own heading, so its headings stay small.
    case "heading":
      return ui.el(token.depth <= 2 ? "h3" : "h4", {}, ...inline(ui, token.tokens))
    case "code":
      return ui.el("pre", {}, ui.el("code", {}, String(token.text)))
    case "blockquote":
      return ui.el("blockquote", {}, ...blocks(ui, token.tokens ?? []))
    case "hr":
      return ui.el("hr", {})
    case "list": {
      const list = token as Tokens.List
      const items = list.items.map((item) => ui.el("li", {}, ...blocks(ui, item.tokens)))
      return list.ordered
        ? ui.el("ol", typeof list.start === "number" && list.start !== 1 ? { start: String(list.start) } : {}, ...items)
        : ui.el("ul", {}, ...items)
    }
    case "table": {
      const table = token as Tokens.Table
      return ui.el(
        "div",
        { class: "table" },
        ui.el(
          "table",
          {},
          ui.el("thead", {}, ui.el("tr", {}, ...table.header.map((cell) => ui.el("th", {}, ...inline(ui, cell.tokens))))),
          ui.el(
            "tbody",
            {},
            ...table.rows.map((row) => ui.el("tr", {}, ...row.map((cell) => ui.el("td", {}, ...inline(ui, cell.tokens))))),
          ),
        ),
      )
    }
    // A tight list item's text, inside an `li`.
    case "text":
      return "tokens" in token && token.tokens ? ui.el("span", {}, ...inline(ui, token.tokens)) : String(token.text)
    default:
      return ui.el("p", {}, token.raw)
  }
}

const blocks = (ui: Page.TemplateUI, tokens: ReadonlyArray<Token>): Array<Node> =>
  tokens.flatMap((token) => block(ui, token) ?? [])

// A block tokenizer leaves fenced examples alone, even when a rule is wrapped in backticks.
const rule = /^ {0,3}`?[─-╿]+`?[ \t]*(?:\n|$)/
const decoration: TokenizerExtension = {
  name: "insight", level: "block",
  start: source => source.search(/^ {0,3}`?(?:[─-╿]|★)/m),
  tokenizer(source) {
    const line = rule.exec(source)
    if (line) return { type: "hr", raw: line[0] }
    if (!/^ {0,3}`?★/.test(source)) return
    const aside = /^ {0,3}`?★[ \t]+([^\n]+)\n([\s\S]*?)^ {0,3}`?[─-╿]+`?[ \t]*(?:\n|$)/m.exec(source)
    if (aside?.index === 0) return {
      type: "insight", raw: aside[0], label: aside[1]!.replace(/[`─-╿\s]+$/, ""), tokens: this.lexer.blockTokens(aside[2]!, []),
    }
  },
}

const lex = (text: string) => Lexer.lex(text, {
  gfm: true, extensions: { block: [decoration.tokenizer], startBlock: [decoration.start!], renderers: {}, childTokens: {} },
})

const plain = (token: Token): string => {
  switch (token.type) {
    case "code": case "html": case "hr": case "space": return ""
    case "br": return "\n"
    case "list": return (token as Tokens.List).items.map(plain).join("\n")
    default: return "tokens" in token && token.tokens ? token.tokens.map(plain).join("") : "text" in token ? String(token.text) : ""
  }
}

export const previewLine = (text: string) => {
  for (const block of lex(text)) {
    const line = plain(block).trim().split("\n", 1)[0]
    if (line) return line.slice(0, 160)
  }
  return undefined
}

/** How the text ends, in one sentence. */
export const lastSentence = (text: string) => {
  const line = lex(text).map((block) => plain(block).trim()).filter(Boolean).at(-1)?.split("\n").at(-1)
  return line === undefined ? undefined : [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(line)].at(-1)?.segment.trim().slice(0, 160)
}

/** What `text` starts with, up to its first full stop or line break. */
export const firstSentence = (text: string) => {
  const [line = ""] = text.trim().split("\n")
  const [first] = new Intl.Segmenter("en", { granularity: "sentence" }).segment(line)
  return (first?.segment ?? "").trim().replace(/[.:]$/, "")
}

/** Draws Markdown text as elements. */
export const markdown = (ui: Page.TemplateUI, text: string): Array<Node> => blocks(ui, lex(text))
