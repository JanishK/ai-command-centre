import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, post } from "@/lib/api";
import type { User } from "@/lib/types";

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: () => get<{ user: User | null; mfaRequired?: boolean; passkeyAvailable?: boolean }>("/auth/me"), staleTime: 60_000 });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post("/auth/logout"),
    onSettled: () => {
      qc.clear();
      window.location.assign("/login");
    },
  });
}
