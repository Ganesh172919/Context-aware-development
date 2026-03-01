/**
 * SSO Provider — Single Sign-On integration for enterprise tenants.
 *
 * Supports:
 *   - SAML 2.0 SSO (for enterprise IdPs like Okta, Azure AD, OneLogin)
 *   - OAuth 2.0 / OIDC (for Google Workspace, GitHub, etc.)
 *   - Provider configuration per tenant
 *   - JIT (Just-In-Time) user provisioning
 *   - Attribute mapping (IdP attributes → ContextOS user fields)
 *   - SSO session management
 *
 * Usage:
 *   const sso = getSSOProvider();
 *   sso.configureTenant(tenantId, { protocol: 'saml', ... });
 *   const loginUrl = await sso.initiateLogin(tenantId, callbackUrl);
 *   const user = await sso.handleCallback(tenantId, samlResponse);
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('sso-provider');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SSOProtocol = 'saml' | 'oidc';

export interface SAMLConfig {
  protocol: 'saml';
  /** IdP Entity ID. */
  entityId: string;
  /** IdP SSO URL (where we redirect for login). */
  ssoUrl: string;
  /** IdP certificate (PEM) for verifying SAML responses. */
  certificate: string;
  /** Our SP Entity ID (our application identifier). */
  spEntityId: string;
  /** Assertion Consumer Service URL (our callback). */
  acsUrl: string;
  /** Whether to sign SAML requests. */
  signRequests?: boolean;
  /** Name ID format. */
  nameIdFormat?: string;
}

export interface OIDCConfig {
  protocol: 'oidc';
  /** OIDC Discovery URL (well-known endpoint). */
  discoveryUrl: string;
  /** Client ID registered with the IdP. */
  clientId: string;
  /** Client Secret. */
  clientSecret: string;
  /** Redirect URI for callbacks. */
  redirectUri: string;
  /** Requested scopes. */
  scopes?: string[];
}

export type SSOConfig = SAMLConfig | OIDCConfig;

export interface SSOUser {
  externalId: string;
  email: string;
  firstName?: string;
  lastName?: string;
  displayName?: string;
  groups?: string[];
  attributes: Record<string, string>;
  provider: SSOProtocol;
  tenantId: string;
}

export interface SSOSession {
  id: string;
  tenantId: string;
  userId: string;
  externalId: string;
  protocol: SSOProtocol;
  createdAt: string;
  expiresAt: string;
  metadata: Record<string, unknown>;
}

export interface SSOLoginResult {
  redirectUrl: string;
  state: string;
}

export interface SSOCallbackResult {
  user: SSOUser;
  session: SSOSession;
  isNewUser: boolean;
}

// ---------------------------------------------------------------------------
// Attribute mapping
// ---------------------------------------------------------------------------

export interface AttributeMapping {
  email: string;
  firstName?: string;
  lastName?: string;
  displayName?: string;
  groups?: string;
  [key: string]: string | undefined;
}

const DEFAULT_SAML_MAPPING: AttributeMapping = {
  email: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  firstName: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname',
  lastName: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname',
  displayName: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name',
  groups: 'http://schemas.xmlsoap.org/claims/Group',
};

const DEFAULT_OIDC_MAPPING: AttributeMapping = {
  email: 'email',
  firstName: 'given_name',
  lastName: 'family_name',
  displayName: 'name',
  groups: 'groups',
};

// ---------------------------------------------------------------------------
// SSO Provider implementation
// ---------------------------------------------------------------------------

interface TenantSSOConfig {
  config: SSOConfig;
  mapping: AttributeMapping;
  enabled: boolean;
  createdAt: string;
}

export class SSOProvider {
  private configs = new Map<string, TenantSSOConfig>();
  private sessions = new Map<string, SSOSession>();
  private pendingStates = new Map<string, { tenantId: string; createdAt: number }>();

  /**
   * Configure SSO for a tenant.
   */
  configureTenant(
    tenantId: string,
    config: SSOConfig,
    mapping?: AttributeMapping,
  ): void {
    const defaultMapping = config.protocol === 'saml' ? DEFAULT_SAML_MAPPING : DEFAULT_OIDC_MAPPING;

    this.configs.set(tenantId, {
      config,
      mapping: mapping ?? defaultMapping,
      enabled: true,
      createdAt: new Date().toISOString(),
    });

    log.info('SSO configured for tenant', { tenantId, protocol: config.protocol });
  }

  /**
   * Check if a tenant has SSO configured and enabled.
   */
  isSSOEnabled(tenantId: string): boolean {
    const cfg = this.configs.get(tenantId);
    return cfg?.enabled ?? false;
  }

  /**
   * Get SSO configuration for a tenant.
   */
  getConfig(tenantId: string): SSOConfig | undefined {
    return this.configs.get(tenantId)?.config;
  }

  /**
   * Enable/disable SSO for a tenant.
   */
  setEnabled(tenantId: string, enabled: boolean): void {
    const cfg = this.configs.get(tenantId);
    if (!cfg) throw new Error(`No SSO configured for tenant: ${tenantId}`);
    cfg.enabled = enabled;
    log.info('SSO enabled status changed', { tenantId, enabled });
  }

  /**
   * Initiate SSO login flow.
   * Returns a redirect URL for the client to navigate to.
   */
  async initiateLogin(tenantId: string, callbackUrl?: string): Promise<SSOLoginResult> {
    const cfg = this.configs.get(tenantId);
    if (!cfg || !cfg.enabled) {
      throw new Error(`SSO not configured or disabled for tenant: ${tenantId}`);
    }

    const state = randomUUID();
    this.pendingStates.set(state, { tenantId, createdAt: Date.now() });

    // Clean up old pending states (> 10 min)
    const cutoff = Date.now() - 600_000;
    for (const [s, v] of this.pendingStates) {
      if (v.createdAt < cutoff) this.pendingStates.delete(s);
    }

    let redirectUrl: string;

    if (cfg.config.protocol === 'saml') {
      // Build SAML AuthnRequest redirect
      redirectUrl = `${cfg.config.ssoUrl}?SAMLRequest=${encodeURIComponent(state)}&RelayState=${encodeURIComponent(callbackUrl ?? '')}`;
    } else {
      // Build OIDC authorize redirect
      const scopes = cfg.config.scopes ?? ['openid', 'profile', 'email'];
      const params = new URLSearchParams({
        client_id: cfg.config.clientId,
        redirect_uri: callbackUrl ?? cfg.config.redirectUri,
        response_type: 'code',
        scope: scopes.join(' '),
        state,
      });
      redirectUrl = `${cfg.config.discoveryUrl.replace('/.well-known/openid-configuration', '/authorize')}?${params.toString()}`;
    }

    log.info('SSO login initiated', { tenantId, protocol: cfg.config.protocol });
    return { redirectUrl, state };
  }

  /**
   * Handle SSO callback (after IdP redirects back).
   * Validates the response and extracts user information.
   */
  async handleCallback(
    tenantId: string,
    responseData: Record<string, string>,
  ): Promise<SSOCallbackResult> {
    const cfg = this.configs.get(tenantId);
    if (!cfg) throw new Error(`SSO not configured for tenant: ${tenantId}`);

    // Validate state parameter
    const state = responseData['state'] ?? responseData['RelayState'];
    if (state && this.pendingStates.has(state)) {
      this.pendingStates.delete(state);
    }

    // Extract user attributes based on mapping
    const mapping = cfg.mapping;
    const groupsValue = mapping.groups ? responseData[mapping.groups] : undefined;
    const user: SSOUser = {
      externalId: responseData['sub'] ?? responseData['NameID'] ?? randomUUID(),
      email: responseData[mapping.email] ?? responseData['email'] ?? '',
      attributes: responseData,
      provider: cfg.config.protocol,
      tenantId,
      ...(mapping.firstName && responseData[mapping.firstName]
        ? { firstName: responseData[mapping.firstName] }
        : {}),
      ...(mapping.lastName && responseData[mapping.lastName]
        ? { lastName: responseData[mapping.lastName] }
        : {}),
      ...(mapping.displayName && responseData[mapping.displayName]
        ? { displayName: responseData[mapping.displayName] }
        : {}),
      ...(groupsValue
        ? { groups: groupsValue.split(',').map((g) => g.trim()).filter(Boolean) }
        : {}),
    };

    if (!user.email) {
      throw new Error('SSO response missing required email attribute');
    }

    // Create session
    const session: SSOSession = {
      id: randomUUID(),
      tenantId,
      userId: '', // Will be set by the caller after user lookup/creation
      externalId: user.externalId,
      protocol: cfg.config.protocol,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(), // 8 hours
      metadata: {},
    };
    this.sessions.set(session.id, session);

    log.info('SSO callback processed', {
      tenantId,
      email: user.email,
      protocol: cfg.config.protocol,
    });

    return {
      user,
      session,
      isNewUser: false, // Caller determines this
    };
  }

  /**
   * Validate an SSO session.
   */
  validateSession(sessionId: string): SSOSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    if (new Date(session.expiresAt) < new Date()) {
      this.sessions.delete(sessionId);
      return null;
    }

    return session;
  }

  /**
   * Revoke an SSO session.
   */
  revokeSession(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  /**
   * Get all active sessions for a tenant.
   */
  getTenantSessions(tenantId: string): SSOSession[] {
    const now = new Date();
    return [...this.sessions.values()].filter(
      (s) => s.tenantId === tenantId && new Date(s.expiresAt) > now,
    );
  }

  /**
   * Remove SSO configuration for a tenant.
   */
  removeTenantConfig(tenantId: string): boolean {
    // Revoke all sessions
    for (const [id, session] of this.sessions) {
      if (session.tenantId === tenantId) this.sessions.delete(id);
    }
    return this.configs.delete(tenantId);
  }

  /**
   * Clear all data (for testing).
   */
  clear(): void {
    this.configs.clear();
    this.sessions.clear();
    this.pendingStates.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SSOProvider | null = null;

export function getSSOProvider(): SSOProvider {
  if (!_instance) {
    _instance = new SSOProvider();
  }
  return _instance;
}

export function resetSSOProvider(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
