export const CLIENT_METADATA_ROUTE = '/oauth/client-metadata.json';
export const OAUTH_CALLBACK_ROUTE = '/oauth/callback';
export const OAUTH_JWKS_ROUTE = '/oauth/jwks.json';

export interface OAuthClientMetadata {
  client_id: string;
  client_name: string;
  client_uri: string;
  redirect_uris: string[];
  grant_types: ['authorization_code', 'refresh_token'];
  response_types: ['code'];
  scope: 'atproto transition:generic';
  token_endpoint_auth_method: 'private_key_jwt' | 'none';
  token_endpoint_auth_signing_alg?: 'ES256';
  dpop_bound_access_tokens: true;
  application_type: 'web';
  jwks_uri?: string;
}

export interface ClientMetadataOptions {
  hasPublicJwk?: boolean;
}

/**
 * Builds ATProto-compliant OAuth client metadata for the given app origin.
 */
export function buildClientMetadata(appOrigin: string, options: ClientMetadataOptions = {}): OAuthClientMetadata {
  const origin = new URL(appOrigin).origin;
  const hasPublicJwk = options.hasPublicJwk ?? true;

  const base: OAuthClientMetadata = {
    client_id: `${origin}${CLIENT_METADATA_ROUTE}`,
    client_name: 'AwesomeUnreal',
    client_uri: origin,
    redirect_uris: [`${origin}${OAUTH_CALLBACK_ROUTE}`],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    scope: 'atproto transition:generic',
    token_endpoint_auth_method: hasPublicJwk ? 'private_key_jwt' : 'none',
    dpop_bound_access_tokens: true,
    application_type: 'web',
  };

  if (hasPublicJwk) {
    base.token_endpoint_auth_signing_alg = 'ES256';
    base.jwks_uri = `${origin}${OAUTH_JWKS_ROUTE}`;
  }

  return base;
}
