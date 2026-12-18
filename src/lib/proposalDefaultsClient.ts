"use client";

// 브라우저에서 회사 기본값 읽기 — 한 화면에서 여러 번 불러도 요청은 한 번
import { useEffect, useState } from "react";
import { FACTORY_PROPOSAL_DEFAULTS, normalizeProposalDefaults, type ProposalDefaults } from "@/lib/proposalData";

let cache: Promise<ProposalDefaults> | null = null;

export function fetchProposalDefaults(force = false): Promise<ProposalDefaults> {
  if (!cache || force) {
    cache = fetch("/api/settings/proposal", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(d => normalizeProposalDefaults(d?.defaults))
      .catch(() => {
        cache = null;
        return FACTORY_PROPOSAL_DEFAULTS;
      });
  }
  return cache;
}

/** 화면이 열릴 때 미리 불러 둔다 — 제안서 열기(팝업)는 클릭 즉시 동기로 해야 하므로 */
export function useProposalDefaults(): ProposalDefaults {
  const [d, setD] = useState<ProposalDefaults>(FACTORY_PROPOSAL_DEFAULTS);
  useEffect(() => {
    let alive = true;
    fetchProposalDefaults(true).then(v => alive && setD(v));
    return () => {
      alive = false;
    };
  }, []);
  return d;
}
