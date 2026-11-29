import type { DataContract } from "@/types/contracts";

const CONTRACTS_STORAGE_KEY = "datapilot_saved_contracts_v1";

export function loadLocalContracts(): DataContract[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CONTRACTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DataContract[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalContract(contract: DataContract): DataContract[] {
  const existing = loadLocalContracts().filter((c) => c.id !== contract.id);
  const next = [contract, ...existing].slice(0, 30);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CONTRACTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function removeLocalContract(contractId: string): DataContract[] {
  const next = loadLocalContracts().filter((c) => c.id !== contractId);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CONTRACTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
