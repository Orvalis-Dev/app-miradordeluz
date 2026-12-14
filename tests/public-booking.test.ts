import { describe, expect, test } from "bun:test";
import {
  ApiError, bookingContactErrors, bookingEndpoint, bookingToday, createBookingClient,
  createIdempotencyKey, isSavedReceipt, overlapsStay, receiptWhatsappLink, stayWhatsappMessage,
  type BookingPayload, type BookingReceipt,
} from "../src/utils/public-booking";

const receipt: BookingReceipt = {
  reference: "WEB-ABCDEFGHIJKL", status: "pending_confirmation", pending_until: "2026-11-09T15:30:00-03:00",
  total: 10000, deposit: 4000, balance: 6000, check_in_time: "15:00", check_out_time: "10:00",
  transfer_instructions: "Solo QA", whatsapp_number: "12025550123",
};

const availability = {
  tenant_name: "QA", check_in_time: "15:00", check_out_time: "10:00",
  cabins: [{ id: 31, name: "Unidad interna de QA", capacity: 4, blocked_ranges: [] }],
};

const stay = { cabin_id: 31, check_in_date: "2026-11-18", check_out_date: "2026-11-20", num_guests: 2 };
const payload: BookingPayload = {
  ...stay,
  price_token: "a".repeat(64),
  client: { name: "Huésped de prueba", dni: "99876543", phone: "+12025550123" },
};

describe("booking público", () => {
  test("deriva la ruta pública desde URL y slug, sin tokens ni credenciales", () => {
    const expected = "https://pms.example.test/api/v1/public/tenants/mirador/booking";
    expect(bookingEndpoint("https://pms.example.test", "mirador")).toBe(expected);
    expect(bookingEndpoint("https://pms.example.test/api/v1/", "mirador")).toBe(expected);
    expect(bookingEndpoint("https://pms.example.test/api", "mirador")).toBe(expected);
    expect(bookingEndpoint("https://token@pms.example.test", "mirador")).toBeNull();
    expect(bookingEndpoint("https://pms.example.test", "../tenant")).toBeNull();
    expect(bookingEndpoint(undefined, "mirador")).toBeNull();
  });

  test("compara noches con salida excluida y fechas del alojamiento", () => {
    const cabin = { id: 31, name: "Cabaña 1", capacity: 4, blocked_ranges: [{ from: "2026-11-14", to: "2026-11-18" }] };
    expect(overlapsStay(cabin, stay)).toBe(false);
    expect(overlapsStay(cabin, { ...stay, check_in_date: "2026-11-17" })).toBe(true);
    expect(overlapsStay(cabin, { check_in_date: "2026-11-12", check_out_date: "2026-11-14" })).toBe(false);
    expect(bookingToday(new Date("2026-11-10T01:00:00Z"))).toBe("2026-11-09");
  });

  test("solo exige nombre y teléfono válido", () => {
    expect(bookingContactErrors({ name: "Huésped de prueba", phone: "+12025550168" })).toEqual({});
    expect(bookingContactErrors({ name: " ", phone: "abcdefg" })).toEqual({
      name: expect.any(String), phone: expect.any(String),
    });
  });

  test("abre WhatsApp con una solicitud legible y separa el link del alojamiento", () => {
    expect(isSavedReceipt({ receipt, stay, cabinName: "Cabaña 1" })).toBe(true);
    expect(isSavedReceipt({ receipt: { ...receipt, pending_until: null }, stay, cabinName: "Cabaña 1" })).toBe(true);
    expect(isSavedReceipt({ receipt: { ...receipt, pending_until: "no válido" }, stay, cabinName: "Cabaña 1" })).toBe(false);
    const pms = `https://dev.example.test/solicitudes-web?referencia=${receipt.reference}`;
    const saved = { receipt: { ...receipt, management_url: pms }, stay, cabinName: "Cabaña 1" };
    const link = new URL(receiptWhatsappLink(saved, payload.client.name)!);
    expect(link.origin).toBe("https://wa.me");
    expect(link.pathname).toBe("/12025550123");
    const message = link.searchParams.get("text")!;
    expect(message).toStartWith("Hola, quiero confirmar una reserva a nombre de Huésped de prueba:\n\n• Entrada: 18 de noviembre de 2026\n• Salida: 20 de noviembre de 2026\n• Cabaña: Cabaña 1\n• Personas: 2");
    expect(message).toEndWith(`Para el alojamiento: abrir la solicitud en el PMS (este link es de uso interno. No entrar).\n${pms}`);
    expect(message).not.toContain(payload.client.phone);
    expect(message).not.toContain(payload.client.dni!);
    expect(receiptWhatsappLink({ ...saved, receipt: { ...receipt, whatsapp_number: "javascript:alert(1)" } })).toBeNull();
  });

  test("usa una referencia de respaldo si el enlace no corresponde, y mantiene fechas claras entre años", () => {
    const saved = {
      receipt: { ...receipt, management_url: `https://dev.example.test/solicitudes-web?referencia=${receipt.reference}&token=bad` },
      stay: { ...stay, check_in_date: "2026-12-31", check_out_date: "2027-01-02", num_guests: 1 },
      cabinName: "Cabaña 1",
    };
    const message = new URL(receiptWhatsappLink(saved)!).searchParams.get("text")!;
    expect(message).toContain("• Entrada: 31 de diciembre de 2026\n• Salida: 2 de enero de 2027\n• Cabaña: Cabaña 1\n• Personas: 1");
    expect(message).toEndWith(`Referencia para el alojamiento: ${receipt.reference}`);
    expect(message).not.toContain("https://");
  });

  test("una consulta sin tarifa lleva el mismo formato pero no incluye link de gestión", () => {
    const message = stayWhatsappMessage(stay, "Cabaña 1", "  Lucía\nRíos ", true);
    expect(message).toStartWith("Hola, quiero consultar disponibilidad y tarifas a nombre de Lucía Ríos:");
    expect(message).toEndWith("• Cabaña: Cabaña 1\n• Personas: 2");
    expect(message).not.toContain("PMS");
  });

  test("distingue rango verificado, no verificable y API sin política iCal", async () => {
    const [base] = availability.cabins;
    const verified = { from: "2026-11-15", to: "2026-11-19" };
    const fetcher = (async () => Response.json({
      success: true,
      data: { ...availability, cabins: [
        base,
        { ...base, id: 32, verified_range: null },
        { ...base, id: 33, verified_range: verified },
        { ...base, id: 34, verified_range: { from: "2026-11-30", to: "2026-11-29" } },
        { ...base, id: 35, verified_range: { from: "2026-11-31", to: "2026-12-01" } },
      ] },
    })) as typeof fetch;
    const { cabins } = await createBookingClient("https://pms.example.test/booking", fetcher).availability();
    expect(cabins).toHaveLength(5);
    expect(cabins[0]).not.toHaveProperty("verified_range");
    expect(cabins[1].verified_range).toBeNull();
    expect(cabins[2].verified_range).toEqual(verified);
    expect(cabins[3].verified_range).toBeNull();
    expect(cabins[4].verified_range).toBeNull();
  });

  test("envía parámetros por rangos, cotiza en backend y reutiliza cuerpo y clave en reintentos", async () => {
    const calls: { url: string; method?: string; headers: Headers; body?: BodyInit | null; credentials?: RequestCredentials }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, headers: new Headers(init?.headers), body: init?.body, credentials: init?.credentials });
      return Response.json({ success: true, data: url.endsWith("/requests") ? receipt : url.endsWith("/quote") ? {} : availability });
    }) as typeof fetch;
    const client = createBookingClient("https://pms.example.test/booking", fetcher);
    await client.availability({ from: stay.check_in_date, to: stay.check_out_date });
    await client.quote(stay);
    const key = createIdempotencyKey();
    await client.request(payload, key);
    await client.request(payload, key);
    expect(calls[0].url).toBe("https://pms.example.test/booking?from=2026-11-18&to=2026-11-20");
    expect(calls[1].url).toEndWith("/quote");
    expect(calls[1].body).toBe(JSON.stringify(stay));
    expect(calls[2].url).toEndWith("/requests");
    expect(calls[2].headers.get("Idempotency-Key")).toBe(key);
    expect(calls[3]).toEqual(calls[2]);
    expect(calls[2].headers.has("Authorization")).toBe(false);
    expect(calls[2].credentials).toBe("omit");
  });

  test("descarta solo la cabaña con datos incompletos sin liberar noches ni romper las demás", async () => {
    const decode = (blocked_ranges: unknown) => {
      const fetcher = (async () => Response.json({
        success: true, data: { ...availability, cabins: [
          { ...availability.cabins[0], blocked_ranges, minimum_guests: 2 },
          { ...availability.cabins[0], id: 32 },
        ] },
      })) as typeof fetch;
      return createBookingClient("https://example.test", fetcher).availability();
    };
    for (const invalid of [undefined, [{ from: "2026-02-30", to: "2026-03-04" }], [{ from: "2026-11-10", to: "2026-11-10" }]]) {
      expect((await decode(invalid)).cabins.map(({ id }) => id)).toEqual([32]);
    }
    const result = await decode([{ from: "2026-11-18", to: "2026-11-20", source: "interno", id: 31 }]);
    expect(result.cabins[0].blocked_ranges).toEqual([{ from: "2026-11-18", to: "2026-11-20" }]);
    expect(result.cabins[0].minimum_guests).toBe(2);
  });

  test("conserva el aviso de estadía mínima al cotizar y enviar", async () => {
    const message = "Para estas fechas la estadía mínima es de 3 noches.";
    const fields = { minimum_nights: [message] };
    const invalid = (async () => Response.json({ success: false, errors: fields }, { status: 422 })) as typeof fetch;
    const client = createBookingClient("https://example.test", invalid);
    await expect(client.quote(payload)).rejects.toMatchObject({ status: 422, message, fields });
    await expect(client.request(payload, "test-key-123456789")).rejects.toMatchObject({ status: 422, message, fields });
  });

  test("expone 422 como validación y trata 404 como canal deshabilitado", async () => {
    const invalid = (async () => Response.json({ success: false, errors: { price_token: ["Cambió el precio"] } }, { status: 422 })) as typeof fetch;
    await expect(createBookingClient("https://example.test", invalid).request(payload, "test-key-123456789")).rejects.toMatchObject({
      status: 422, message: "Cambió el precio", fields: { price_token: ["Cambió el precio"] },
    });
    const disabled = (async () => Response.json({ success: false }, { status: 404 })) as typeof fetch;
    await expect(createBookingClient("https://example.test", disabled).availability()).rejects.toBeInstanceOf(ApiError);
  });
});
