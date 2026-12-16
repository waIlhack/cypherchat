import { redirect } from "next/navigation";
import { ChatApp } from "@/components/chat-app";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const username = user.user_metadata?.username ?? user.email?.split("@")[0] ?? "usuario";
  return <ChatApp initialUser={{ id: user.id, username }} />;
}
