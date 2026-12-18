"use client";

import { useCallback, useEffect, useState } from "react";
import AppHeader from "@/components/AppHeader";
import ProposalDefaultsForm from "@/components/admin/ProposalDefaultsForm";

interface AppUser {
  email: string;
  name: string;
  role: "admin" | "user";
  created_at: string;
  last_login_at: string | null;
  added_by: string | null;
}

function fmtDate(s: string | null) {
  if (!s) return "–";
  const d = new Date(s);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function AdminPage() {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [owner, setOwner] = useState("");
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await fetch("/api/admin/users");
    const d = await r.json().catch(() => ({}));
    if (r.ok) {
      setUsers(d.users);
      setOwner(d.owner);
      const now = Date.now();
      setRecent((d.users as AppUser[]).filter(u => u.last_login_at && now - new Date(u.last_login_at).getTime() < 7 * 864e5).length);
    } else setMsg({ type: "err", text: d.error ?? "목록을 불러오지 못했습니다" });
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const call = async (method: string, body?: object, qs = "") => {
    setBusy(true);
    setMsg(null);
    const r = await fetch(`/api/admin/users${qs}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      setMsg({ type: "err", text: d.error ?? "처리하지 못했습니다" });
      return false;
    }
    await load();
    return true;
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await call("POST", { email, name, role })) {
      setMsg({ type: "ok", text: `${email.trim()} 계정을 등록했습니다. 해당 Google 계정으로 바로 로그인할 수 있습니다.` });
      setEmail("");
      setName("");
      setRole("user");
    }
  };

  const remove = async (u: AppUser) => {
    if (!confirm(`${u.name || u.email} 계정의 접근 권한을 삭제할까요?\n삭제 후 최대 10분 이내에 접속이 차단됩니다.`)) return;
    if (await call("DELETE", undefined, `?email=${encodeURIComponent(u.email)}`)) {
      setMsg({ type: "ok", text: `${u.email} 계정을 삭제했습니다.` });
    }
  };

  const toggleRole = async (u: AppUser) => {
    const next = u.role === "admin" ? "user" : "admin";
    if (await call("PATCH", { email: u.email, role: next })) {
      setMsg({ type: "ok", text: `${u.email} 권한을 ${next === "admin" ? "관리자" : "사용자"}(으)로 변경했습니다.` });
    }
  };

  const admins = users.filter(u => u.role === "admin").length;

  return (
    <div className="sr-root h-screen flex flex-col bg-slate-100 text-slate-900">
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        precedence="default"
      />
      <AppHeader title="관리자 설정" subtitle="Administration" />

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[1080px] mx-auto px-8 py-8">
          <div className="flex items-end justify-between">
            <div>
              <h1 className="text-[22px] font-bold tracking-tight">사용자 관리</h1>
              <p className="mt-1 text-[13px] text-slate-500">등록된 Google 계정만 시스템에 접속할 수 있습니다.</p>
            </div>
            <div className="flex gap-px rounded-md overflow-hidden ring-1 ring-slate-200 bg-slate-200">
              <Stat label="전체 사용자" value={users.length} />
              <Stat label="관리자" value={admins} />
              <Stat label="최근 7일 접속" value={recent} />
            </div>
          </div>

          {msg && (
            <div
              className={`mt-6 rounded-md px-4 py-3 text-[13px] ring-1 ${
                msg.type === "ok" ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-rose-50 text-rose-700 ring-rose-200"
              }`}
            >
              {msg.text}
            </div>
          )}

          {/* 등록 */}
          <form onSubmit={add} className="mt-6 rounded-lg bg-white ring-1 ring-slate-200 p-5">
            <div className="text-[14px] font-semibold">사용자 등록</div>
            <div className="mt-3 grid grid-cols-[1.4fr_1fr_160px_auto] gap-3 items-end">
              <Field label="Google 이메일">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@gmail.com"
                  className="input"
                />
              </Field>
              <Field label="이름 (선택)">
                <input value={name} onChange={e => setName(e.target.value)} placeholder="홍길동" maxLength={40} className="input" />
              </Field>
              <Field label="권한">
                <select value={role} onChange={e => setRole(e.target.value as "user" | "admin")} className="input">
                  <option value="user">사용자</option>
                  <option value="admin">관리자</option>
                </select>
              </Field>
              <button
                type="submit"
                disabled={busy}
                className="h-10 px-5 rounded-md bg-[#0b1b33] text-white text-[13px] font-semibold hover:bg-[#13294b] disabled:bg-slate-300"
              >
                등록
              </button>
            </div>
            <p className="mt-3 text-[12px] text-slate-500">
              관리자는 사용자 등록·삭제·권한 변경이 가능합니다. 삭제된 계정은 최대 10분 이내에 접속이 차단됩니다.
            </p>
            <p className="mt-2 text-[12px] text-amber-700 bg-amber-50 ring-1 ring-amber-200 rounded-md px-3 py-2">
              Google 로그인 앱이 &lsquo;테스트 중&rsquo; 상태이므로, 새 사용자는{" "}
              <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer" className="underline font-medium">
                Google Cloud › 대상 › 테스트 사용자
              </a>
              에도 같은 이메일을 추가해야 로그인할 수 있습니다.
            </p>
          </form>

          {/* 목록 */}
          <div className="mt-6 rounded-lg bg-white ring-1 ring-slate-200 overflow-hidden">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-slate-500 text-[12px]">
                <tr className="[&>th]:h-10 [&>th]:px-4 [&>th]:text-left [&>th]:font-medium [&>th]:border-b [&>th]:border-slate-200">
                  <th>사용자</th>
                  <th className="w-28">권한</th>
                  <th className="w-40">최근 접속</th>
                  <th className="w-40">등록일</th>
                  <th className="w-48 text-right!">관리</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-400">
                      불러오는 중…
                    </td>
                  </tr>
                )}
                {!loading &&
                  users.map(u => {
                    const isOwner = u.email === owner;
                    return (
                      <tr key={u.email} className="[&>td]:h-14 [&>td]:px-4 [&>td]:border-b [&>td]:border-slate-100 hover:bg-slate-50/60">
                        <td>
                          <div className="flex items-center gap-3">
                            <span className="w-8 h-8 rounded-full bg-slate-200 text-slate-600 text-[12px] font-bold flex items-center justify-center">
                              {(u.name || u.email).charAt(0).toUpperCase()}
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900">{u.name || <span className="text-slate-400">이름 미입력</span>}</div>
                              <div className="text-[12px] text-slate-500">{u.email}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium ring-1 ring-inset ${
                              u.role === "admin" ? "bg-sky-50 text-sky-700 ring-sky-600/20" : "bg-slate-50 text-slate-600 ring-slate-500/20"
                            }`}
                          >
                            {u.role === "admin" ? "관리자" : "사용자"}
                          </span>
                          {isOwner && <span className="ml-1.5 text-[11px] text-slate-400">최초</span>}
                        </td>
                        <td className="text-slate-600 tabular-nums">{fmtDate(u.last_login_at)}</td>
                        <td className="text-slate-600 tabular-nums">{fmtDate(u.created_at)}</td>
                        <td className="text-right">
                          {!isOwner && (
                            <div className="inline-flex gap-1.5">
                              <button
                                onClick={() => toggleRole(u)}
                                disabled={busy}
                                className="h-8 px-3 rounded-md ring-1 ring-slate-300 text-[12px] text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                              >
                                {u.role === "admin" ? "사용자로 변경" : "관리자로 변경"}
                              </button>
                              <button
                                onClick={() => remove(u)}
                                disabled={busy}
                                className="h-8 px-3 rounded-md ring-1 ring-rose-200 text-[12px] text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                              >
                                삭제
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>

          <ProposalDefaultsForm />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-white px-5 py-2.5 min-w-[110px]">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-[20px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[12px] text-slate-500 mb-1.5">{label}</span>
      {children}
    </label>
  );
}
