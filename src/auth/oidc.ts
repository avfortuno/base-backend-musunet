import * as client from 'openid-client'
export type OidcSettings = {
  issuer: string
  clientId: string
  clientSecret: string
  redirectUri: string
  scope: string
  allowInsecure: boolean
}
export type OidcRuntime = {
  redirectUri: string
  createAuthorization(input: {
    state: string
    nonce: string
  }): Promise<{ url: string; codeVerifier: string }>
  exchangeCallback(input: {
    currentUrl: URL
    state: string
    nonce: string
    codeVerifier: string
  }): Promise<{ iss: string; sub: string }>
}
export async function createOidcRuntime(
  settings: OidcSettings,
): Promise<OidcRuntime> {
  const execute = [client.enableNonRepudiationChecks]
  if (settings.allowInsecure) execute.push(client.allowInsecureRequests)
  const config = await client.discovery(
    new URL(settings.issuer),
    settings.clientId,
    settings.clientSecret,
    undefined,
    { execute },
  )
  const expectedIssuer = config.serverMetadata().issuer
  return {
    redirectUri: settings.redirectUri,
    async createAuthorization({ state, nonce }) {
      const codeVerifier = client.randomPKCECodeVerifier()
      const codeChallenge = await client.calculatePKCECodeChallenge(
        codeVerifier,
      )
      const url = client.buildAuthorizationUrl(config, {
        redirect_uri: settings.redirectUri,
        scope: settings.scope,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
        nonce,
      })
      return { url: url.href, codeVerifier }
    },
    async exchangeCallback({ currentUrl, state, nonce, codeVerifier }) {
      const tokens = await client.authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: codeVerifier,
        expectedState: state,
        expectedNonce: nonce,
        idTokenExpected: true,
      })
      const claims = tokens.claims()
      if (!claims || typeof claims.sub !== 'string' || !claims.sub)
        throw Error('Identidad OIDC inválida')
      if (claims.iss !== expectedIssuer)
        throw Error('Emisor OIDC inválido')
      return { iss: claims.iss, sub: claims.sub }
    },
  }
}
