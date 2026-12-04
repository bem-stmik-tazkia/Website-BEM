"use server";

import { createClient } from "@/utils/supabase/server";
import { getServiceRoleClient } from "@/lib/auth";
import { isRegistrationPrivatePath } from "@/lib/registration-utils";

/**
 * Generates short-lived (5 min) signed URLs strictly for private registration files
 * owned by the currently authenticated student (`user.id` verified against both auth & storage path).
 */
export async function getOwnRegistrationSignedUrls(
  agendaId: string,
  paths: string[]
): Promise<Record<string, string>> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !agendaId) return {};

  const ownPaths = Array.from(
    new Set(
      paths.filter((p): p is string =>
        isRegistrationPrivatePath(p, { agendaId, userId: user.id })
      )
    )
  );
  if (ownPaths.length === 0) return {};

  const service = getServiceRoleClient();
  const { data, error } = await service.storage
    .from("registration_private")
    .createSignedUrls(ownPaths, 300);

  if (error || !data) {
    console.warn("[getOwnRegistrationSignedUrls] Failed:", error?.message);
    return {};
  }

  const result: Record<string, string> = {};
  for (const item of data) {
    if (item.path && item.signedUrl) {
      result[item.path] = item.signedUrl;
    }
  }
  return result;
}
