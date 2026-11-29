/**
 * ASTRATRADE AI — Public Runtime Configuration
 *
 * Leave SUPABASE_URL and SUPABASE_ANON_KEY empty during local demo mode.
 * NEVER put your Supabase SERVICE_ROLE key in this client-side file.
 */
export const APP_CONFIG = {
  SUPABASE_URL: "https://bfeaebzroixydkzbqicd.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_29WEceI965SbvQDsWIlvww_p5I5ZCVj"
};

/**
 * Coordonnées WhatsApp affichées aux clients pour la validation des demandes.
 */
export const PAYMENT_CONTACT = {
  whatsappDisplay: "+50948325556",
  whatsappLinkNumber: "50948325556"
};

/**
 * Coordonnées WhatsApp officielles pour devenir promoteur ASTRATRADE AI.
 */
export const PROMOTER_CONTACT = {
  whatsappDisplay: "+50936882966",
  whatsappLinkNumber: "50936882966"
};

export function isSupabaseConfigured() {
  return Boolean(APP_CONFIG.SUPABASE_URL && APP_CONFIG.SUPABASE_ANON_KEY);
}
