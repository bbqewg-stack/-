// MapLibre 웹워커 파일을 public/maplibre 로 복사 (번들러가 import.meta.url 기준 경로를 바꿔 워커를 못 찾는 문제 방지)
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public/maplibre", { recursive: true });
copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "public/maplibre/maplibre-gl-worker.mjs");
console.log("copied maplibre worker");
