import type { AiTextGenerationToolInputWithFunction } from '@cloudflare/ai-utils'

export type Tool = AiTextGenerationToolInputWithFunction

const NO_CANDIDATES = '候補がありません'

export function chooseRandom(items: string[]): string {
  if (items.length === 0) return NO_CANDIDATES
  return items[Math.floor(Math.random() * items.length)]
}

// カンマ (半角 , / 全角 、) があればカンマと改行で区切り、無ければ空白で区切る。
// 「カレー ライス,ラーメン」のように空白を含む候補はカンマ区切りなら保てる。
export function splitItems(raw: string): string[] {
  const separator = /[,、]/.test(raw) ? /[,、\n]/ : /\s+/
  return raw
    .split(separator)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

// モデルは items を文字列でも配列でも渡してくるし、配列の 1 要素に
// "a,b,c" を詰めてくることもあるので、どの形でも候補ごとに分ける。
function parseItems(raw: unknown): string[] {
  if (typeof raw === 'string') return splitItems(raw)
  if (Array.isArray(raw)) return raw.flatMap((v) => splitItems(String(v)))
  return []
}

export const TOOLS: Tool[] = [
  {
    name: 'pick_one',
    description: [
      '選択肢の中から 1 つだけをランダムに選んで返す tool。',
      '用途: 「A か B か選んで」「どっちにする？」「どれか決めて」「選んで A B C」のような 1 件抽選の依頼のみ。',
      '用途外: 「シャッフル」「順番を決めて」「並び替え」のような複数件の順序付け依頼にはこの tool を呼んではいけない。対応不可なので tool を呼ばず自然文で返す。',
      '引数 items には選択肢を区切った文字列を渡す。区切りはカンマ (半角 , / 全角 、) でも空白でもよいので、ユーザーが空白で並べた候補は書き換えずそのまま渡してよい (例: "カレー,ラーメン,うどん" / "たろう はなこ じろう")。',
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        items: {
          type: 'string',
          description: 'カンマ区切りまたは空白区切りの選択肢 (例: "カレー,ラーメン,うどん" / "たろう はなこ じろう")',
        },
      },
      required: ['items'],
    },
    function: async (args: { items?: unknown }) => {
      return chooseRandom(parseItems(args?.items))
    },
  },
]
