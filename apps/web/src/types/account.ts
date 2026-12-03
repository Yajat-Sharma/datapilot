export type Plan = "free" | "pro";

export interface MeResponse {
  id: string;
  email: string | null;
  plan: Plan;
  max_upload_mb: number;
  subscription_status: string | null;
  renews_at: string | null;
  ends_at: string | null;
  portal_url: string | null;
  billing_enabled: boolean;
}

export interface CheckoutResponse {
  url: string;
}
