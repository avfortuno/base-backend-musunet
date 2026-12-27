export function resolveCliIdentity(options, config, { required = false } = {}) {
  const issuer = options.issuer
  const subject = options.subject
  if ((issuer === undefined) !== (subject === undefined))
    throw Error('Usa --issuer y --subject juntos')
  if (issuer === undefined) {
    if (required) throw Error('Usa --issuer y --subject')
    return null
  }
  if (
    typeof issuer !== 'string' ||
    issuer.length === 0 ||
    issuer.length > 500 ||
    typeof subject !== 'string' ||
    subject.length === 0 ||
    subject.length > 255
  )
    throw Error('Identidad OIDC inválida')
  try {
    const url = new URL(issuer)
    if (!/^https?:$/.test(url.protocol)) throw Error()
  } catch {
    throw Error('Emisor OIDC inválido')
  }
  const trusted = config.OIDC_ISSUER
  if (config.AUTH_MODE === 'oidc') {
    if (!trusted) throw Error('Configuración OIDC incompleta')
    if (issuer !== trusted) throw Error('Emisor no coincide con OIDC_ISSUER')
  } else if (trusted && issuer !== trusted) {
    throw Error('Emisor no coincide con OIDC_ISSUER')
  }
  return { issuer, subject }
}
