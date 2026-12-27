export function resp(
  status: number,
  msg: string,
  data: unknown = null,
  totalRows?: number,
) {
  const ok = Number(status < 400)
  return { status, ok, err: 1 - ok, msg, data, totalRows }
}
export type Resp = ReturnType<typeof resp>
