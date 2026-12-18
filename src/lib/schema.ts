import { supabase } from './supabase'

/** Версия схемы БД, которую ждёт это приложение (последняя миграция) */
export const EXPECTED_SCHEMA = 17

export type SchemaState = { version: number | null; ok: boolean; note: string }

/** Проверка: применены ли все миграции. Нужна, чтобы вместо вечной загрузки показать точную причину. */
export async function checkSchema(): Promise<SchemaState> {
  const { data, error } = await supabase.rpc('schema_version')
  if (error) {
    const m = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase()
    if (m.includes('42883') || m.includes('pgrst202') || m.includes('could not find'))
      return { version: null, ok: false, note: `В базе нет функции schema_version: миграции не выполнены до 0013 (нужна версия ${EXPECTED_SCHEMA}).` }
    return { version: null, ok: false, note: 'Не удалось связаться с базой данных. Проверьте интернет и адрес проекта Supabase.' }
  }
  const v = Number(data)
  if (v < EXPECTED_SCHEMA) return { version: v, ok: false, note: `В базе применены миграции до ${String(v).padStart(4, '0')}, а нужны до ${String(EXPECTED_SCHEMA).padStart(4, '0')}. Выполните недостающие файлы из supabase/migrations по порядку.` }
  return { version: v, ok: true, note: '' }
}
