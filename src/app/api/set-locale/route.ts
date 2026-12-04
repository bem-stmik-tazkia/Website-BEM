import { NextRequest, NextResponse } from "next/server";

const VALID_LOCALES = ["en", "id", "ar", "ja", "fr"];

export async function POST(request: NextRequest) {
  let locale: unknown;
  try {
    const body = await request.json();
    locale = body?.locale;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (typeof locale !== "string" || !VALID_LOCALES.includes(locale)) {
    return NextResponse.json({ error: "Invalid locale" }, { status: 400 });
  }

  const response = NextResponse.json({ ok: true });
  // Set locale cookie — maxAge 1 year
  response.cookies.set("NEXT_LOCALE", locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return response;
}
