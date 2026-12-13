export function trackWhatsAppClick(event: MouseEvent) {
  if (!(event.target instanceof Element)) return;

  const link = event.target.closest<HTMLAnchorElement>("a[data-whatsapp-location]");
  if (!link?.dataset.whatsappLocation) return;

  trackWhatsAppInquiry(link.dataset.whatsappLocation, link.dataset.whatsappCabinId);
}

export function trackWhatsAppInquiry(location: string, cabinId?: string) {
  window.dataLayer ??= [];
  window.dataLayer.push({
    event: "whatsapp_click",
    event_category: "conversion",
    cta_location: location,
    // Clear the previous cabin in GTM's data model for general contact clicks.
    cabana_id: cabinId,
  });
}
