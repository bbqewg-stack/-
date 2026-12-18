import { redirect } from "next/navigation";

// 메인 화면 = 부지 검토 (작업 순서: 부지 검토 → 모듈 배치도 → 용량 분석)
export default function Home() {
  redirect("/site-review");
}
