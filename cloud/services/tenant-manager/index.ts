export interface Tenant {
  id: string;
  name: string;
  plan: 'free' | 'pro' | 'enterprise';
  isActive: boolean;
}

export class TenantManager {
  private tenants = new Map<string, Tenant>();

  public createTenant(name: string, plan: Tenant['plan']): Tenant {
    const id = `org_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const tenant: Tenant = { id, name, plan, isActive: true };
    this.tenants.set(id, tenant);
    return tenant;
  }

  public getTenant(id: string): Tenant | undefined {
    return this.tenants.get(id);
  }

  public suspendTenant(id: string): boolean {
    const tenant = this.tenants.get(id);
    if (tenant) {
      tenant.isActive = false;
      return true;
    }
    return false;
  }

  /**
   * Resolve logical context directory for a cloud tenant (Multi-Tenancy Isolation)
   */
  public getTenantContextRoot(id: string): string {
    return `/cloud/data/tenants/${id}/Context`;
  }
}
