import { WHATSAPP_NUMBER } from "@constants/whatsapp";
import React from "react";

interface WhatsAppButtonProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  trackingLocation: string;
  trackingCabinId?: string;
  phoneNumber?: string;
  message?: string;
  className?: string;
  children?: React.ReactNode;
}

export const WhatsAppButton: React.FC<WhatsAppButtonProps> = ({
  phoneNumber = WHATSAPP_NUMBER,
  message = "¡Hola! Estuve viendo su página web y me gustaría conocer la disponibilidad y las tarifas de las cabañas. ¿Me podrían orientar?",
  className = "",
  children,
  trackingLocation,
  trackingCabinId,
  href,
  ...props
}) => {
  const whatsappUrl =
    href ||
    `https://wa.me/${phoneNumber}${message ? `?text=${encodeURIComponent(message)}` : ""}`;

  return (
    <a
      href={whatsappUrl}
      data-whatsapp-location={trackingLocation}
      data-whatsapp-cabin-id={trackingCabinId}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      {...props}
    >
      {children || "WhatsApp"}
    </a>
  );
};
