// 轻量结构化校验：模型输出必须满足字段与类型，否则抛错（方案 6.3 节：JSON 在流结束后解析）
export interface ConceptItem { name: string; year: string; relation: string; strength: number; origin: string }
export interface ConceptGraph { center: string; concepts: ConceptItem[] }

export function parseConceptGraph(raw: string): ConceptGraph {
  const text = raw.trim().replace(/^```json\s*/i, '').replace(/```\s*$/, '')
  const obj = JSON.parse(text)
  if (typeof obj?.center !== 'string' || !Array.isArray(obj?.concepts)) throw new Error('结构化输出缺少 center 或 concepts')
  const concepts = obj.concepts.map((c: any) => {
    if (typeof c?.name !== 'string' || !c.name) throw new Error('概念项缺少 name')
    return {
      name: c.name, year: String(c.year ?? ''), relation: String(c.relation ?? '相关'),
      strength: Math.max(1, Math.min(5, Number(c.strength) || 1)), origin: String(c.origin ?? ''),
    }
  })
  return { center: obj.center, concepts }
}
