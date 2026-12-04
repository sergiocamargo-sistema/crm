export interface VerifiedIdentity {
  readonly id: string;
  /** UID Google/Firebase verificado quando id representa o acesso estável do CRM. */
  readonly authenticationUid?: string;
  readonly email: string;
  readonly name: string;
  readonly provider: string;
  readonly emailVerified: boolean;
  /** Diferencia a sessão do app da identidade Google verificada pelas credenciais IAM locais. */
  readonly authenticationMethod?: 'firebase-session' | 'google-iam';
  readonly authenticatedAt?: number;
}

export interface IdentityProvider {
  verify(token: string): Promise<VerifiedIdentity>;
}
