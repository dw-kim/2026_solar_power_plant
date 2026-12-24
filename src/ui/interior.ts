// 설비 내부 뷰어: Blender 단면 모델을 부품별로 나눠 보여 주고, 설명선과 추정값을 붙인다
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import type { Block, Layout } from '../layout';
import { blockCap, blockMW, daySeries, type State } from '../model';
import { bindCharts, fmt, lineChart } from './chart';
import { ymd } from '../sun';
import { Tree, unitName, type Unit } from './tree';
import { AoRenderer } from './ao';
import { badge, dcac, kv, sec, tempNoise } from './panel';

export type EqId = 'pv_module' | 'string_inverter' | 'unit_transformer' | 'bess_container' | 'mv_skid' | 'main_transformer' | 'switchboard' | 'hv_switchgear' | 'control_room';
export interface EqCtx { l: Layout; b: Block; k: number; /** 어레이 번호 */ i: number; /** 변전소·ESS 설비 순번 */ n: number; s: State; ess: number; soc: number }
type V3 = [number, number, number];
interface PartDef { id: string; name: string; desc: string; /** 분해했을 때 이동 방향(m) */ ex?: V3; /** 설명 없이 형태만 */ quiet?: boolean }
interface EqDef { name: string; sub: string; ex: number; cam: V3; parts: PartDef[]; note?: string }

// 좌표: x 오른쪽, y 위, z 앞
export const EQ: Record<EqId, EqDef> = {
  pv_module: { name: '태양광 모듈', sub: '유리부터 정션박스까지 7개 층', ex: 0.75, cam: [1.1, 0.75, 1.25], parts: [
    { id: 'glass', name: '강화유리', desc: '3.2 mm 저철분 유리, 우박과 먼지 차단', ex: [0, 0.62, 0] },
    { id: 'eva_top', name: '봉지재 (앞)', desc: 'EVA 필름, 셀을 습기에서 보호', ex: [0, 0.42, 0] },
    { id: 'cells', name: '태양전지 셀', desc: '하프컷 144셀, 9버스바 직렬 연결', ex: [0, 0.2, 0] },
    { id: 'eva_bottom', name: '봉지재 (뒤)', desc: '셀과 백시트를 접착', ex: [0, 0.02, 0] },
    { id: 'backsheet', name: '백시트', desc: '절연과 방습, 뒷면 보호', ex: [0, -0.16, 0] },
    { id: 'frame', name: '알루미늄 프레임', desc: '구조물에 고정, 접지 연결', ex: [0, -0.36, 0] },
    { id: 'jbox', name: '정션박스', desc: '바이패스 다이오드 3개, MC4 커넥터', ex: [0, -0.6, 0] }] },
  string_inverter: { name: '스트링 인버터', sub: '직류 1,500 V를 교류 800 V로 변환', ex: 0.55, cam: [-0.35, 0.4, 1.9], parts: [
    { id: 'case', name: '외함', desc: 'IP66 방수·방진 함체', quiet: true },
    { id: 'cover', name: '전면 커버', desc: '상태 표시등, 감전 경고', ex: [-1.5, 0.15, -1.7] },
    { id: 'dc_input', name: '직류 입력 단자', desc: 'MC4 커넥터 12개, 스트링 6회로', ex: [0,-0.12,0.08] },
    { id: 'dc_switch', name: '직류 개폐기', desc: '점검 때 패널 쪽 회로 차단', ex: [0,-0.02,0.14] },
    { id: 'mppt', name: 'MPPT 승압부', desc: '최대출력점을 찾아 전압을 올리는 리액터', ex: [0,-0.01,0.1] },
    { id: 'capacitors', name: 'DC 링크 커패시터', desc: '직류 전압의 흔들림 완화', ex: [0,0,0.1] },
    { id: 'power_board', name: 'IGBT 전력 모듈', desc: '고속 스위칭으로 교류 파형 생성', ex: [0,0.02,0.1] },
    { id: 'control_board', name: '제어 기판', desc: 'DSP 제어, 절연·누설 감시, 통신', ex: [0.05,0.03,0.16] },
    { id: 'ac_filter', name: '교류 필터', desc: 'LCL 리액터로 고조파 제거', ex: [0.03,0,0.1] },
    { id: 'ac_output', name: '교류 출력 단자', desc: '3상 800 V, 서지 보호기 포함', ex: [0.03,-0.08,0.1] },
    { id: 'heatsink', name: '방열판', desc: '알루미늄 핀으로 스위칭 열 방출', ex: [0,0.3,-0.3] },
    { id: 'fans', name: '냉각 팬', desc: '온도에 따라 회전수 조절', ex: [0,-0.05,-0.5] }] },
  unit_transformer: { name: '유닛 변압기', sub: '0.8 kV를 22.9 kV로 승압하는 컴팩트 변전소', ex: 0.45, cam: [2.2, 2.3, 6.6], parts: [
    { id: 'enclosure', name: '외함', desc: '', quiet: true },
    { id: 'roof', name: '지붕', desc: '환기구 일체형 덮개', ex: [0,1.5,-0.5] },
    { id: 'lv_board', name: '저압 분기반', desc: '인버터 회로별 차단기 8개', ex: [-0.1,0,0.5] },
    { id: 'acb', name: '기중차단기 (ACB)', desc: '저압 주차단, 과전류 보호', ex: [-0.1,0.05,1.3] },
    { id: 'tank', name: '변압기 탱크', desc: '절연유와 방열핀', quiet: true },
    { id: 'core', name: '철심', desc: '규소강판 적층, 자속 통로' },
    { id: 'lv_winding', name: '저압 권선', desc: '800 V, 구리박 권선' },
    { id: 'hv_winding', name: '고압 권선', desc: '22.9 kV, 원판형 권선', ex: [0,0,0.5] },
    { id: 'bushings', name: '부싱', desc: '탱크를 관통하는 절연 단자', ex: [0,0.45,0] },
    { id: 'protection', name: '유온·압력 계전기', desc: '과열과 내부 가스압 감시', ex: [0,0.45,0] },
    { id: 'rmu', name: '고압 개폐기 (RMU)', desc: '가스절연 3회로, 환상 선로 연결', ex: [0.1,0,0.5] },
    { id: 'cables', name: '내부 배선', desc: '저압반, 변압기, 개폐기 연결', ex: [0,0.45,0], quiet: true }] },
  bess_container: { name: 'BESS 배터리 컨테이너', sub: '20피트 리튬인산철 배터리 컨테이너', ex: 0.4, cam: [2.2, 2.3, 6.4], parts: [
    { id: 'frame', name: '컨테이너 프레임', desc: '', quiet: true },
    { id: 'roof', name: '지붕', desc: '', ex: [0, 1.9, -1.4], quiet: true },
    { id: 'hvac', name: '공조기', desc: '배터리 온도를 25 ℃ 안팎으로 유지', ex: [-0.5,0.1,0] },
    { id: 'racks', name: '리튬 배터리 랙', desc: '랙당 모듈 8개 직렬', ex: [0,0,0.5] },
    { id: 'racks_back', name: '뒤쪽 배터리 랙', desc: '앞뒤 2열, 총 12랙' },
    { id: 'module', name: '배터리 모듈 내부', desc: '각형 LFP 셀 직렬 연결, 셀 감시 기판', ex: [0, 0, 2.2] },
    { id: 'bms', name: '고전압 BMS', desc: '전압·온도 감시, 랙 단위 차단', ex: [0,0.35,0.5] },
    { id: 'combiner', name: '배터리 결합반', desc: '랙 출력을 모으고 퓨즈로 보호', ex: [0,0,0.6] },
    { id: 'fire', name: '소화 설비', desc: '조기 감지 후 소화 약제 방출', ex: [0,0,0.7] },
    { id: 'sensor', name: '연기·가스 감지기', desc: '열폭주 전 가스를 먼저 감지', ex: [0,0.4,0] },
    { id: 'door', name: '점검문', desc: '환기 그릴과 잠금 봉', ex: [1.4,0,0] }] },
  mv_skid: { name: 'PCS·승압 스키드', sub: '배터리 직류와 22.9 kV 계통을 잇는 양방향 변환기', ex: 0.4, cam: [1.4, 1.5, 6.4], parts: [
    { id: 'base', name: '스키드 베이스', desc: '', quiet: true },
    { id: 'pcs_case', name: 'PCS 함체', desc: '', quiet: true },
    { id: 'dc_breaker', name: '직류 차단기', desc: '배터리 컨테이너별 회로 분리', ex: [0, 0, 0.8] },
    { id: 'igbt', name: 'IGBT 스택', desc: '3상 양방향 전력 변환', ex: [0, 0, 0.7] },
    { id: 'dc_link', name: 'DC 링크 커패시터', desc: '직류 전압 평활, 적층 부스바', ex: [0, 0, 0.7] },
    { id: 'filter', name: '교류 필터', desc: '스위칭 고조파 제거', ex: [0, 0, 0.7] },
    { id: 'controller', name: '제어기', desc: 'EMS 지령에 따라 충·방전 제어', ex: [0, 0, 0.8] },
    { id: 'tank', name: '변압기 탱크', desc: '', quiet: true },
    { id: 'core', name: '철심', desc: '규소강판 적층' },
    { id: 'lv_w', name: '저압 권선', desc: '0.69 kV, 구리박 권선' },
    { id: 'hv_w', name: '고압 권선', desc: '22.9 kV, 원판형 권선', ex: [0, 0, 0.4] },
    { id: 'bush', name: '부싱', desc: '탱크를 관통하는 절연 단자', ex: [0, 0.3, 0] },
    { id: 'gauges', name: '계기', desc: '', ex: [0, 0.3, 0], quiet: true },
    { id: 'links', name: '연결 도체', desc: '', ex: [0, 0.3, 0], quiet: true },
    { id: 'rmu', name: '고압 개폐기 (RMU)', desc: '모선 접속과 보호', ex: [0.4, 0, 0.2] }] },
  main_transformer: { name: '주변압기', sub: '22.9 kV를 154 kV로 승압', ex: 0.45, cam: [3.6, 2.6, 11.5], parts: [
    { id: 'base', name: '기초', desc: '', quiet: true },
    { id: 'tank', name: '탱크', desc: '', quiet: true },
    { id: 'cover', name: '상부 덮개', desc: '', ex: [0,0.9,0], quiet: true },
    { id: 'core', name: '철심', desc: '방향성 규소강판, 3각 구조' },
    { id: 'lv_winding', name: '저압 권선', desc: '22.9 kV 측 구리 권선' },
    { id: 'insulation', name: '절연 통', desc: '권선 사이 절연지와 유로' },
    { id: 'hv_winding', name: '고압 권선', desc: '154 kV 측 원판형 권선', ex: [0,0,0.6] },
    { id: 'oltc', name: '부하 탭 절환기', desc: '운전 중 권선비를 바꿔 전압 조정', ex: [0.2,0,0.9] },
    { id: 'hv_bushing', name: '154 kV 부싱', desc: '콘덴서형 절연 단자', ex: [0,0.9,0] },
    { id: 'lv_bushing', name: '22.9 kV 부싱', desc: '배전반 쪽 인입 단자', ex: [0,0.9,0] },
    { id: 'conservator', name: '콘서베이터', desc: '절연유 팽창 흡수, 유면 표시', ex: [-0.3,0.9,0] },
    { id: 'buchholz', name: '부흐홀츠 계전기', desc: '내부 고장 가스 감지', ex: [0,0.9,0] },
    { id: 'radiator', name: '방열기', desc: '절연유 자연 순환 냉각', ex: [1,0,0] },
    { id: 'fans', name: '냉각 팬', desc: '유온이 오르면 단계별 기동', ex: [1,0,0.7] }] },
  switchboard: { name: '22.9 kV 배전반', sub: '금속폐쇄형 수배전반 1면, 옆면을 연 단면 (왼쪽이 앞문)', ex: 0.45, cam: [-0.75, 0.42, 1.9], parts: [
    { id: 'case', name: '외함', desc: '', quiet: true },
    { id: 'door', name: '차단기실 문', desc: '', ex: [-0.75, 0, 0], quiet: true },
    { id: 'relay', name: '디지털 보호 계전기', desc: '과전류·지락 검출, SCADA 통신', ex: [-0.75, 0.05, 0] },
    { id: 'control', name: '저압 제어 배선', desc: '제어 전원 차단기, 단자대, 보조 계전기' },
    { id: 'vcb', name: '진공차단기 (VCB)', desc: '인출형 대차, 고장전류 차단', ex: [-0.35, 0, 0] },
    { id: 'interrupter', name: '진공 인터럽터', desc: '진공 속에서 접점을 떼어 아크 소호', ex: [-0.35, 0, 0] },
    { id: 'busbar', name: '3상 모선', desc: '열수축 절연 구리 부스바' },
    { id: 'ct', name: '변류기 (CT)', desc: '계전기와 계량기용 전류 측정' },
    { id: 'vt', name: '계기용 변압기 (VT)', desc: '전압 계측용, 퓨즈 일체 인출형', ex: [-0.35, 0, 0] },
    { id: 'earthing', name: '접지 개폐기', desc: '점검 때 선로를 접지' },
    { id: 'cable', name: '케이블 종단', desc: '22.9 kV CNCV 케이블과 피뢰기' }] },
  hv_switchgear: { name: '154 kV 가스차단기', sub: '한 상 단면. 구조가 보이도록 접점을 벌려 놓았다', ex: 0.35, cam: [2.0, 1.9, 7.6], parts: [
    { id: 'support', name: '지지대', desc: '', quiet: true },
    { id: 'tank', name: '가스 탱크', desc: '접지된 금속 탱크, 가스 밀봉' },
    { id: 'fixed', name: '고정 접점', desc: '계통 쪽 통전부', ex: [0.35,0,0] },
    { id: 'moving', name: '가동 접점', desc: '차단 때 약 0.05초 안에 분리' },
    { id: 'nozzle', name: '소호 노즐', desc: '압축 가스를 불어 아크 소멸' },
    { id: 'rod', name: '절연 조작봉', desc: '기구의 힘을 접점에 전달' },
    { id: 'mechanism', name: '스프링 조작기구', desc: '스프링 에너지로 투입·차단', ex: [-0.7,0,0] },
    { id: 'bushings', name: '부싱', desc: '가공선과 연결되는 애자', ex: [0,0.55,0] },
    { id: 'ct', name: '변류기 (CT)', desc: '보호·계량용 전류 측정', ex: [0,0.22,0] },
    { id: 'gas', name: '가스 밀도계', desc: '누설되면 경보 후 차단 잠금', ex: [0,0,0.3] }] },
  control_room: { name: '관제동 (SCADA)', sub: '발전소 감시제어실과 전산실', ex: 0.25, cam: [3.2, 8.2, 13.5], parts: [
    { id: 'building', name: '건물', desc: '', quiet: true },
    { id: 'roof', name: '지붕', desc: '', ex: [0, 12, -10], quiet: true },
    { id: 'videowall', name: '상황판', desc: '단지 출력, 계통, 기상 표시', ex: [0, 1.2, 0] },
    { id: 'desks', name: '운전원 콘솔', desc: '24시간 감시, 원격 개폐 조작', ex: [0, 0, 0] },
    { id: 'servers', name: 'SCADA 서버', desc: '이중화 서버와 운전 이력 저장', ex: [0, 1.0, 0] },
    { id: 'rtu', name: 'RTU·통신반', desc: '전력거래소·한전 급전 통신', ex: [0, 1.0, 0] },
    { id: 'ups', name: '무정전 전원 (UPS)', desc: '정전 때 제어 전원 유지', ex: [0, 0, 1.6] },
    { id: 'hvac', name: '항온항습기', desc: '전산 장비 온도 유지', ex: [-1.0, 0, 0] }] },
};

/** 부품별 현재값. 기상 기반 추정 출력에서 계산한 시뮬레이션 값 */
function values(id: EqId, c: EqCtx): Record<string, string> {
  const { l, b, k, s, ess, soc } = c, mw = blockMW(l, b, s), cap = blockCap(l, b), lf = mw / cap, t = s.wx.temp, v = dcac(s, l, b, k), P = l.plant, grid = Math.max(0, s.acMW - ess), gl = grid / P.capacityMW, deg = (x: number) => `${fmt(x)} °C`;
  const kA = (p: number, kv: number) => `${fmt((p * 1000) / (Math.sqrt(3) * kv), 0)} A`, units = 12, pe = Math.abs(ess) / units;
  switch (id) {
    case 'pv_module': return { cells: deg(s.tcell), glass: `${fmt(s.poa, 0)} W/m²`, backsheet: deg(s.tcell - 1.5), jbox: `${fmt(v.vdc / 28)} V` };
    case 'string_inverter': return { dc_input: `${fmt(v.vdc, 0)} V, ${fmt(v.idc, 0)} A`, power_board: deg(t + 8 + (v.ac / v.cap) * 42), ac_output: `${fmt(v.ac, 0)} kW`, heatsink: deg(t + 4 + (v.ac / v.cap) * 26), capacitors: `${fmt(v.vdc, 0)} V`, control_board: b.faultInv === k && b.fault === 'trip' ? '절연저항 저하, 트립' : v.ac ? '정상 운전' : '대기', fans: `${fmt(Math.min(100, (v.ac / v.cap) * 130), 0)} %` };
    case 'unit_transformer': return { hv_winding: `22.9 kV, ${kA(mw, 22.9)}`, lv_winding: `800 V, ${kA(mw, 0.8)}`, protection: deg(t + 18 + lf * 32), acb: mw > 0 ? '투입' : '대기', lv_board: `${b.inv.filter((x) => x > 0).length} / ${b.inv.length} 회로`, rmu: '투입' };
    case 'bess_container': return { racks: `충전율 ${fmt(soc * 100, 0)} %`, bms: `셀 ${fmt(3.2 + soc * 0.14, 2)} V, 편차 ${fmt(6 + pe * 1.5, 0)} mV`, hvac: deg(24.5 + pe * 0.35), combiner: `${fmt((pe * 1000) / 4 / 1.3, 0)} A`, fire: '정상 대기', sensor: '이상 없음' };
    case 'mv_skid': return { igbt: deg(t + 10 + (pe / 6) * 45), dc_link: `${fmt(1290 + soc * 90, 0)} V`, controller: ess > 0.05 ? `충전 ${fmt(pe)} MW` : ess < -0.05 ? `방전 ${fmt(pe)} MW` : '대기', hv_w: kA(pe, 22.9), lv_w: kA(pe, 0.69), rmu: '투입' };
    case 'main_transformer': return { hv_bushing: `154 kV, ${kA(grid / 2, 154)}`, lv_bushing: kA(grid / 2, 22.9), hv_winding: deg(t + 22 + gl * 38), conservator: `유온 ${deg(t + 15 + gl * 30)}`, oltc: `탭 ${9 + Math.round(gl * 3)} / 17`, fans: gl > 0.55 ? '1단 운전' : '정지', buchholz: '정상' };
    case 'switchboard': return { vcb: '투입', ct: kA(s.acMW / 6, 22.9), busbar: `22.9 kV`, vt: `${fmt(22.9 + 0.2 * lf, 2)} kV`, relay: '정상 감시', earthing: '개방' };
    case 'hv_switchgear': return { moving: '투입', ct: kA(grid, 154), gas: `${fmt(0.62 + t * 0.001, 2)} MPa`, mechanism: '축세 완료' };
    case 'control_room': return { desks: `${fmt(s.acMW)} MW 감시 중`, servers: '주·예비 정상', rtu: '통신 정상', ups: '배터리 100 %', hvac: deg(22.4) };
  }
}

/** 실시간 계측값: 추정 출력에 초 단위 흔들림을 얹은 시뮬레이션. [이름, 값, 최대, 단위, 소수 자리, 흔들림(비율)] */
type M = [name: string, v: number, max: number, unit: string, digits: number, jitter: number];
interface Detail { st: string; /** 주요 값 (첫 항목)과 게이지 */ m: M[]; state: [string, string][]; spec: [string, string][]; log: [string, string][]; /** 오늘 곡선: 태양광 출력 비율 또는 ESS */ day: 'ac' | 'ess' | 'soc' | 'poa'; k: number; unit: string; dayName: string }
function detail(id: EqId, c: EqCtx): Detail {
  const { l, b, k, i, s } = c, P = l.plant, cap = blockCap(l, b), mw = blockMW(l, b, s), inv = b.faultInv === k, d1 = ymd(s.t - 86400000), day = (n: number) => ymd(s.t - n * 86400000), E = P.essMWh ?? 0;
  const v = dcac(s, l, b, k), kw = (cap * 1000) / b.tables.length, out = s.unit * b.soil * b.inv[k] * kw, T = s.tcell + tempNoise(b, i), tr = Math.ceil(P.capacityMW / 2 / 0.9 / 5) * 5, grid = Math.max(0, s.acMW - c.ess), t = s.wx.temp, lf = mw / cap, amp = (p: number, kv: number) => (p * 1000) / (Math.sqrt(3) * kv);
  const op = c.ess > 0.05 ? '충전' : c.ess < -0.05 ? '방전' : '대기', ok = badge('none'), pe = Math.abs(c.ess) / 12;
  switch (id) {
    case 'pv_module': return { st: badge(b.fault === 'soil' ? 'soil' : 'none'), day: 'ac', k: (kw * b.soil * b.inv[k]) / (P.capacityMW * l.avgFactor), unit: 'kW', dayName: '어레이 출력',
      m: [['어레이 출력', out, kw, 'kW', 1, 0.012], ['스트링 전압', v.vdc, 1500, 'V', 0, 0.002], ['스트링 전류', v.vdc ? (out * 1000) / 0.985 / v.vdc : 0, (kw * 1000) / 1050, 'A', 1, 0.012], ['모듈 온도', T, 80, '°C', 1, 0.002], ['경사면 일사량', s.poa, 1100, 'W/m²', 0, 0.01]],
      state: [['앞 열 그림자', `${fmt(s.shade * 100, 0)} %`], ['오염 손실', `${fmt((1 - b.soil) * 100)} %`]], spec: [['어레이 정격', `${fmt(kw)} kW`], ['구성', '21 × 2 모듈'], ['설치', l.tracker ? '단축 추적식' : `${P.tiltDeg}° 남향 고정`], ['온도 계수', '-0.35 %/°C']], log: [[day(b.cleaned), '패널 세척'], [day(210), '열화상 점검, 이상 없음']] };
    case 'string_inverter': return { st: badge(inv ? b.fault : 'none'), day: 'ac', k: (v.cap * b.soil * b.inv[k]) / (P.capacityMW * l.avgFactor), unit: 'kW', dayName: '교류 출력',
      m: [['교류 출력', v.ac, v.cap, 'kW', 1, 0.01], ['직류 전압', v.vdc, 1500, 'V', 0, 0.002], ['직류 전류', v.idc, (v.cap * 1000) / 1050, 'A', 1, 0.01], ['교류 전류', v.iac, (v.cap * 1000) / (800 * Math.sqrt(3)), 'A', 1, 0.01], ['IGBT 온도', t + 8 + (v.ac / v.cap) * 42, 100, '°C', 1, 0.003]],
      state: [['운전 상태', v.ac ? '계통 연계 운전' : inv && b.fault === 'trip' ? '트립, 현장 확인 필요' : '대기'], ['계통 주파수', '60.00 Hz']], spec: [['정격 출력', `${fmt(v.cap, 0)} kW`], ['최대 직류 전압', '1,500 V'], ['효율', '98.5 %'], ['보호 등급', 'IP66']],
      log: inv && b.fault === 'trip' ? [[`${d1} 14:22`, '절연저항 저하로 트립'], [`${d1} 14:23`, '자동 재기동 실패']] : inv && b.fault === 'string' ? [[`${d1} 11:05`, '스트링 3개 전류 편차 38 %']] : [[day(96), '냉각 팬 청소'], [day(210), '정기 점검, 이상 없음']] };
    case 'unit_transformer': return { st: ok, day: 'ac', k: (cap * 1000 * b.factor) / (P.capacityMW * l.avgFactor), unit: 'kW', dayName: '변압기 출력',
      m: [['통과 전력', mw * 1000, cap * 1000, 'kW', 0, 0.008], ['부하율', lf * 88, 100, '%', 1, 0.008], ['1차 전류 (0.8 kV)', amp(mw, 0.8), amp(cap, 0.8), 'A', 0, 0.008], ['2차 전류 (22.9 kV)', amp(mw, 22.9), amp(cap, 22.9), 'A', 1, 0.008], ['유온', t + 18 + lf * 32, 95, '°C', 1, 0.002]],
      state: [['저압 주차단기', mw > 0 ? '투입' : '대기'], ['고압 개폐기', '투입']], spec: [['정격 용량', `${fmt((cap * 1000) / 0.88, 0)} kVA`], ['전압', '0.8 / 22.9 kV'], ['접속 인버터', `${b.inv.length}대`], ['냉각 방식', '유입 자냉 (ONAN)']], log: [[day(210), '절연유 분석, 정상'], [day(575), '정기 점검, 이상 없음']] };
    case 'bess_container': return { st: ok, day: 'soc', k: 100, unit: '%', dayName: '충전율',
      m: [['충전율', c.soc * 100, 100, '%', 1, 0], [`${op} 전력 (컨테이너)`, (pe / 4) * 1000, ((P.essMW ?? 0) / 48) * 1000, 'kW', 0, 0.01], ['랙 전압', 1290 + c.soc * 90, 1500, 'V', 0, 0.001], ['셀 최고 온도', 25.5 + pe * 1.1, 55, '°C', 1, 0.003], ['셀 전압 편차', 6 + pe * 1.5, 50, 'mV', 1, 0.05]],
      state: [['운전 상태', op], ['소화 설비', '정상 대기'], ['가스 감지', '이상 없음']], spec: [['ESS 전체', `${E} MWh / ${P.essMW} MW`], ['컨테이너 수 (3D 표현)', '48대'], ['컨테이너 용량', `${fmt(E / 48)} MWh`], ['전지', '리튬인산철 (예시)'], ['운전 범위', '충전율 10~95 %']], log: [[day(31), '소화 설비 점검, 정상'], [day(64), '셀 균등 충전 완료']] };
    case 'mv_skid': return { st: ok, day: 'ess', k: 1 / 12, unit: 'MW', dayName: '충·방전 전력',
      m: [[`${op} 전력`, pe, (P.essMW ?? 0) / 12, 'MW', 2, 0.01], ['직류 전압', 1290 + c.soc * 90, 1500, 'V', 0, 0.001], ['직류 전류', (pe * 1e6) / (1290 + c.soc * 90), ((P.essMW ?? 0) / 12) * 1e6 / 1290, 'A', 0, 0.01], ['IGBT 온도', t + 10 + (pe / 6) * 45, 100, '°C', 1, 0.003]],
      state: [['운전 상태', op], ['고압 개폐기', '투입']], spec: [['정격', `${fmt((P.essMW ?? 0) / 12)} MW`], ['전압', '직류 1,300 V / 22.9 kV'], ['접속 컨테이너', '4대']], log: [[day(45), 'IGBT 냉각 필터 교체']] };
    case 'main_transformer': return { st: ok, day: 'ac', k: 0.5, unit: 'MW', dayName: '태양광 출력 분담',
      m: [['통과 전력', grid / 2, tr, 'MW', 1, 0.006], ['부하율', (grid / 2 / tr) * 100, 100, '%', 1, 0.006], ['154 kV 측 전류', amp(grid / 2, 154), amp(tr, 154), 'A', 1, 0.006], ['권선 온도', t + 22 + (grid / P.capacityMW) * 38, 110, '°C', 1, 0.002], ['유온', t + 15 + (grid / P.capacityMW) * 30, 95, '°C', 1, 0.002]],
      state: [['냉각 팬', grid / P.capacityMW > 0.55 ? '1단 운전' : '정지'], ['부흐홀츠 계전기', '정상']], spec: [['정격 용량', `${tr} MVA`], ['전압', '22.9 / 154 kV'], ['냉각 방식', 'ONAN / ONAF'], ['결선', 'YNyn0d1 (예시)']], log: [[day(120), '절연유 가스 분석, 정상'], [day(480), '탭 절환기 점검']] };
    case 'switchboard': return { st: ok, day: 'ac', k: 1 / 6, unit: 'MW', dayName: '회선 전력',
      m: [['회선 전력', s.acMW / 6, P.capacityMW / 6, 'MW', 2, 0.008], ['모선 전압', 22.9 + 0.2 * lf, 25.8, 'kV', 2, 0.001], ['회선 전류', amp(s.acMW / 6, 22.9), 1250, 'A', 0, 0.008]],
      state: [['진공차단기', '투입'], ['접지 개폐기', '개방'], ['보호 계전기', '정상 감시']], spec: [['정격 전압', '25.8 kV'], ['차단 전류', '25 kA'], ['정격 전류', '1,250 A']], log: [[day(88), '보호 계전기 정정값 확인'], [day(210), 'VCB 동작 시험, 정상']] };
    case 'hv_switchgear': return { st: ok, day: 'ac', k: 1, unit: 'MW', dayName: '태양광 출력',
      m: [['송전 전력', grid, P.capacityMW, 'MW', 1, 0.006], ['선로 전압', 154 + 0.6 * lf, 170, 'kV', 1, 0.001], ['선로 전류', amp(grid, 154), 2000, 'A', 0, 0.006], ['가스 압력', 0.62 + t * 0.001, 0.8, 'MPa', 3, 0.0008]],
      state: [['차단기', '투입'], ['조작 스프링', '축세 완료']], spec: [['정격 전압', '170 kV'], ['차단 전류', '50 kA'], ['차단 시간', '3사이클'], ['정격 전류', '2,000 A']], log: [[day(150), '가스 누설 점검, 정상']] };
    case 'control_room': { const bad = l.blocks.filter((x) => x.fault !== 'none'); return { st: ok, day: 'ac', k: 1, unit: 'MW', dayName: '발전소 출력',
      m: [['발전소 출력', s.acMW, P.capacityMW, 'MW', 1, 0.005], ['계통 송전', grid, P.capacityMW, 'MW', 1, 0.005], ['정상 블록', l.blocks.length - bad.length, l.blocks.length, '개', 0, 0], ['전산실 온도', 22.4, 40, '°C', 1, 0.004]],
      state: [['통신 상태', '정상'], ...bad.map((x): [string, string] => [x.name, badge(x.fault)])], spec: [['통신', 'IEC 61850, Modbus TCP'], ['수집 주기', '1초'], ['서버', '이중화']], log: [[day(12), '서버 전환 시험, 정상']] }; }
  }
}
/** 초 단위 계측 흔들림 (시각만으로 정해져 과거 60초도 그대로 다시 그릴 수 있다) */
let seed = 0; // 설비마다 흔들림이 다르게
const wob = (m: M, sec: number) => { const q = m[0].length * 7.3 + m[2] + seed * 1.7, h = Math.sin(sec * 127.1 + q) * 43758.5; return m[1] * (1 + m[5] * (0.55 * Math.sin(sec / 9 + q) + 0.3 * Math.sin(sec / 3.1 + q * 2) + 0.5 * (h - Math.floor(h) - 0.5))); };
function trend(m: M, sec: number) {
  const v = Array.from({ length: 60 }, (_, i) => wob(m, sec - 59 + i)), lo = Math.min(...v), hi = Math.max(...v), pad = Math.max((hi - lo) * 0.25, Math.abs(m[1]) * 0.004, 10 ** -m[4] * 2), a = lo - pad, b = hi + pad;
  const X = (i: number) => (4 + (i / 59) * 284).toFixed(1), Y = (q: number) => (92 - ((q - a) / (b - a)) * 80).toFixed(1), d = v.map((q, i) => `${i ? 'L' : 'M'}${X(i)} ${Y(q)}`).join('');
  return `<svg class="live" viewBox="0 0 340 112" role="img" aria-label="${m[0]} 최근 60초"><line x1="4" x2="288" y1="12" y2="12"/><line x1="4" x2="288" y1="52" y2="52"/><line x1="4" x2="288" y1="92" y2="92"/><path class="fill" d="${d}L288 92L4 92Z"/><path class="ln" d="${d}"/><circle cx="288" cy="${Y(v[59])}" r="4.5"/><text x="294" y="16">${fmt(b, m[4])}</text><text x="294" y="96">${fmt(a, m[4])}</text><text x="4" y="108">60초 전</text><text x="288" y="108" text-anchor="end">지금</text></svg>`;
}


/** 무대 배경: 가운데가 밝은 어두운 회청색 */
function backdrop() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!, q = g.createRadialGradient(128, 118, 10, 128, 128, 185); q.addColorStop(0, '#73828c'); q.addColorStop(0.5, '#4b575f'); q.addColorStop(1, '#2b343a'); g.fillStyle = q; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
interface Live { def: PartDef; o: THREE.Object3D; mats: THREE.MeshStandardMaterial[]; anchor: THREE.Vector3; el: HTMLElement | null; line: SVGPolylineElement | null; dot: SVGCircleElement | null; num: SVGTextElement | null; val: HTMLElement | null }

export class Interior {
  onToggle: (open: boolean) => void = () => {};
  /** 트리에서 설비를 골랐을 때 */ onPick: (u: Unit) => void = () => {};
  /** 지도에서 보기를 눌렀을 때 */ onLocate: (u: Unit) => void = () => {};
  private dlg = document.createElement('dialog');
  private r?: THREE.WebGLRenderer; private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(32, 1, 0.05, 200); private ctl!: OrbitControls;
  private models = new Map<EqId, Promise<Map<string, THREE.Object3D>>>(); private loader!: GLTFLoader; private art!: Promise<THREE.Texture>; private fx!: AoRenderer; private dirty = true; private root = new THREE.Group(); private parts: Live[] = [];
  private id: EqId = 'pv_module'; private u!: Unit; private env!: (u: Unit) => EqCtx; private built: EqId | null = null; private tree: Tree; private ex = 0; private exT = 0; private act: string | null = null; private raf = 0; private tick = 0; private key = new THREE.DirectionalLight('#fff4e4', 2.6); private floor!: THREE.Mesh;
  private still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    this.dlg.id = 'interior'; this.dlg.setAttribute('aria-label', '설비 내부');
    this.dlg.innerHTML = `<header><div><h2></h2><p></p></div><div class="acts"><button class="loc">지도에서 보기</button><button class="x" autofocus>닫기</button></div></header>
      <div class="tabs"><button data-t="tree" aria-pressed="false">설비 목록</button><button data-t="in" aria-pressed="true">내부 모델</button><button data-t="det" aria-pressed="false">실시간 데이터</button></div>
      <nav class="tree" aria-label="단지 설비 목록"></nav>
      <aside class="det" aria-label="실시간 데이터"></aside><div class="tip" hidden></div>
      <div class="stage"><canvas></canvas><svg aria-hidden="true"></svg><div class="labs"></div><button class="all" hidden>전체 보기</button><p class="load" role="status">내부 모델을 불러오는 중</p></div>
      <footer><label>분해<input type="range" min="0" max="100" aria-label="분해 정도"></label><small>값은 시뮬레이션이며, 내부 구조는 일반적인 제품을 본뜬 것입니다.</small></footer>`;
    document.body.append(this.dlg);
    this.$('.x').onclick = () => this.dlg.close();
    this.dlg.addEventListener('click', (e) => { if (e.target === this.dlg) { const r = this.dlg.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) this.dlg.close(); } });
    bindCharts(this.$('.det'), this.$('.tip'));
    this.$('.tabs').onclick = (e) => { const b = (e.target as Element).closest<HTMLElement>('[data-t]'); if (b) this.tab(b.dataset.t!); };
    this.dlg.addEventListener('close', () => { cancelAnimationFrame(this.raf); this.raf = 0; this.onToggle(false); });
    this.$<HTMLInputElement>('input').oninput = (e) => { this.exT = +(e.target as HTMLInputElement).value / 100; };
    this.tree = new Tree(this.$('.tree'), (u) => { this.go(u); this.onPick(u); if (this.dlg.dataset.tab === 'tree') this.tab('in'); });
    this.$('.all').onclick = () => this.focus(null);
    this.$('.loc').onclick = () => { this.dlg.close(); this.onLocate(this.u); };
  }
  private $<T extends HTMLElement = HTMLElement>(s: string) { return this.dlg.querySelector<T>(s)!; }

  private tab(t: string) { this.dlg.dataset.tab = t; this.dlg.querySelectorAll<HTMLElement>('[data-t]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.t === t))); }
  private ctx() { return this.env(this.u); }
  open(u: Unit, env: (u: Unit) => EqCtx) {
    this.env = env;
    if (!this.dlg.open) { this.dlg.showModal(); this.onToggle(true); }
    if (!this.r) this.init();
    this.go(u);
    if (!this.raf) this.loop();
  }
  /** 설비를 바꾼다. 같은 종류면 모델과 시점은 그대로 두고 이름과 값만 바꾼다 */
  private go(u: Unit) {
    this.u = u; const l = this.ctx().l;
    this.$('h2').textContent = unitName(l, u); this.dlg.setAttribute('aria-label', unitName(l, u));
    this.tree.show(l, u); this.tick = 0;
    if (this.built === u.eq && this.id === u.eq) this.info(true); else this.show(u.eq);
  }
  private init() {
    const cv = this.$<HTMLCanvasElement>('canvas'), r = (this.r = new THREE.WebGLRenderer({ canvas: cv, antialias: false, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(2, devicePixelRatio)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.92; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = false;
    this.scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; this.scene.environmentIntensity = 0.55;
    this.key.castShadow = true; this.key.shadow.mapSize.set(4096, 4096); this.key.shadow.normalBias = 0.01;
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.45 })); this.floor.receiveShadow = true;
    this.scene.add(this.root, this.key, this.key.target, this.floor);
    this.ctl = new OrbitControls(this.cam, cv); this.ctl.enableDamping = true; this.ctl.maxPolarAngle = Math.PI * 0.62; this.ctl.enablePan = false;
    this.scene.background = backdrop();
    this.fx = new AoRenderer(r);
    this.ctl.addEventListener('start', () => (this.goal = null));
    this.$('.stage').addEventListener('wheel', (e) => this.wheel(e), { passive: false, capture: true });
    let down = [0, 0]; cv.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    cv.addEventListener('click', (e) => {
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const b = cv.getBoundingClientRect(), rc = new THREE.Raycaster(); rc.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.cam);
      for (const h of rc.intersectObjects(this.parts.filter((p) => !p.def.quiet).map((p) => p.o), true)) { const p = this.parts.find((q) => { let o: THREE.Object3D | null = h.object; while (o && o !== q.o) o = o.parent; return !!o; }); if (p) return this.focus(p.def.id === this.act ? null : p.def.id); }
      this.focus(null);
    });
    this.loader = new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath('/draco/'));
    this.art = new THREE.TextureLoader().loadAsync('/models/interior/decals.webp').then((t) => { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; });
  }
  /** 설비별 모델은 처음 열 때 받는다 */
  private load(id: EqId) {
    let p = this.models.get(id);
    if (!p) { p = Promise.all([this.loader.loadAsync(`/models/interior/${id}.glb`), this.art]).then(([g, art]) => {
      g.scene.traverse((o) => { if (!(o instanceof THREE.Mesh)) return; const m = o.material as THREE.MeshStandardMaterial;
        if (['ST_decal', 'ST_glow', 'ST_pvcell'].includes(m.name)) { m.map = art; m.color.set('#fff'); if (m.name === 'ST_decal') { m.transparent = true; m.alphaTest = 0.02; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; } if (m.name === 'ST_glow') { m.emissiveMap = art; m.emissive.set('#fff'); m.emissiveIntensity = 0.75; } } });
      return new Map(g.scene.children.map((o) => [o.name, o]));
    }); p.catch(() => this.models.delete(id)); this.models.set(id, p); }
    return p;
  }
  /** 오른쪽 실시간 데이터: 위쪽은 1초마다, 제원·이력은 설비가 바뀔 때만 다시 쓴다 */
  private info(full = false) {
    const c = this.ctx(); seed = c.b.i * 13 + c.k * 5 + c.i + c.n * 3; const x = detail(this.id, c), now = Math.floor(Date.now() / 1000), [h, ...rest] = x.m, g = (m: M) => Math.min(100, Math.max(0, (wob(m, now) / m[2]) * 100));
    if (full) {
      this.$('header p').textContent = `${c.l.plant.name}. ${EQ[this.id].sub}`;
      this.$('.det').innerHTML = `<div class="rt"></div><div class="dy"></div>` + sec('제원', kv(x.spec), '예시 제원') + sec('점검 이력', `<ul class="log">${x.log.map(([a, t]) => `<li><b>${a}</b> ${t}</li>`).join('')}</ul>`, '시뮬레이션');
      this.dayKey = '';
    }
    this.$('.rt').innerHTML = `<p class="stat">${x.st}<time>${new Date(now * 1000 + 9 * 3600000).toISOString().slice(11, 19)} 갱신</time></p><div class="hero"><p>${h[0]}</p><strong>${fmt(wob(h, now), h[4])}<em>${h[3]}</em></strong><i class="bar"><i style="width:${g(h)}%"></i></i>${h[3] === '%' ? '' : `<p>정격 ${fmt(h[2], h[2] < 10 ? 1 : 0)} ${h[3]}의 ${fmt(g(h), 0)} %</p>`}</div>${trend(h, now)}`
      + sec('실시간 계측', `<ul class="gauge">${rest.map((m) => `<li><span>${m[0]}</span><b>${fmt(wob(m, now), m[4])} <small>${m[3]}</small></b><i class="bar"><i style="width:${g(m)}%"></i></i></li>`).join('')}</ul>` + kv(x.state), '시뮬레이션');
    const dk = [this.id, c.l.plant.id, c.b.i, c.k, c.i, c.n, Math.floor(c.s.t / 300000)].join();
    if (dk !== this.dayKey) { this.dayKey = dk; const d = daySeries(c.l, c.s.t); this.$('.dy').innerHTML = sec(`오늘 ${x.dayName} (${x.unit})`, lineChart({ t: d.t, series: x.day === 'ess' ? [{ name: '충전', color: '#338ced', v: d.ess.map((q) => Math.max(0, q) * x.k) }, { name: '방전', color: '#e76624', v: d.ess.map((q) => Math.max(0, -q) * x.k) }] : [{ name: x.dayName, color: '#338ced', v: d[x.day].map((q) => q * x.k), area: true }], now: c.s.t, unit: x.unit, label: `오늘 ${x.dayName}` }), '기상 기반 추정'); }
  }
  private dayKey = '';
  private async show(id: EqId) {
    this.id = id; const d = EQ[id], load = this.$('.load');
    this.built = null; this.info(true); this.$('.det').scrollTop = 0;
    load.hidden = false; load.textContent = '내부 모델을 불러오는 중';
    let map: Map<string, THREE.Object3D>;
    try { map = await this.load(id); } catch (e) { console.error(e); load.textContent = '내부 모델을 불러오지 못했습니다. 새로고침해 주세요.'; return; }
    if (this.id !== id) return;
    load.hidden = true; this.act = null; this.dlg.classList.remove('zoom'); this.$('.all').hidden = true;
    this.parts.forEach((p) => p.mats.forEach((m) => m.dispose())); this.root.clear();
    const labs = this.$('.labs'), svg = this.dlg.querySelector<SVGSVGElement>('.stage svg')!; labs.replaceChildren(); svg.replaceChildren();
    this.parts = d.parts.flatMap((def) => {
      const src = map.get(`${id}__${def.id}`); if (!src) { console.warn('내부 부품 없음', id, def.id); return []; }
      const o = src.clone(true), mats: THREE.MeshStandardMaterial[] = [];
      o.traverse((m) => { if (!(m instanceof THREE.Mesh)) return; const mt = (m.material as THREE.MeshStandardMaterial).clone(); m.material = mt; mats.push(mt);
        const gl = { ST_clear: 0.22, ST_eva: 0.2 }[mt.name]; if (gl) { mt.transparent = true; mt.opacity = gl; mt.depthWrite = false; }
        m.castShadow = !gl && mt.name !== 'ST_decal'; m.receiveShadow = true; });
      this.root.add(o); o.position.set(0, 0, 0); o.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(o), a = bb.getCenter(new THREE.Vector3());
      if (src.userData.a) a.fromArray(src.userData.a as number[]);
      let el: HTMLElement | null = null, line: SVGPolylineElement | null = null, dot: SVGCircleElement | null = null, num: SVGTextElement | null = null;
      if (!def.quiet) {
        el = document.createElement('button'); el.className = 'lab'; el.innerHTML = `<b>${def.name}</b><span>${def.desc}</span><em></em>`;
        el.onpointerenter = (e) => { if (e.pointerType === 'mouse') this.paint(def.id); }; el.onpointerleave = () => this.paint(this.act); el.onclick = () => this.focus(this.act === def.id ? null : def.id); labs.append(el);
        const ns = 'http://www.w3.org/2000/svg'; line = document.createElementNS(ns, 'polyline'); dot = document.createElementNS(ns, 'circle'); dot.setAttribute('r', '4'); num = document.createElementNS(ns, 'text'); num.textContent = String(labs.children.length); svg.append(line, dot, num);
      }
      return [{ def, o, mats, anchor: a, el, line, dot, num, val: el?.querySelector('em') ?? null }];
    });
    this.exT = d.ex; this.ex = this.still ? d.ex : 0; this.$<HTMLInputElement>('input').value = String(d.ex * 100);
    // 분해된 상태 전체가 들어오도록 카메라를 맞춘다
    this.place(d.ex); const bb = new THREE.Box3(); this.parts.filter((p) => p.def.id !== 'roof' && p.def.id !== 'cover' || id === 'unit_transformer' || id === 'main_transformer').forEach((p) => bb.expandByObject(p.o));
    const ce = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3()), dir = new THREE.Vector3(...d.cam).normalize();
    this.resize(); const w = this.$('.stage').clientWidth, lx = w > 700 ? Math.max(0.42, (w - 390) / w) : 0.94, ly = 0.86;
    // 모서리 8개가 설명 사이 공간에 꽉 차도록 거리를 맞춘다
    let dist = sz.length() * 2; const v = new THREE.Vector3(); this.cam.near = dist / 400; this.cam.far = dist * 8; this.cam.updateProjectionMatrix();
    for (let k = 0; k < 12; k++) { this.cam.position.copy(ce).addScaledVector(dir, dist); this.cam.lookAt(ce); this.cam.updateMatrixWorld(); let q = 0; for (let i = 0; i < 8; i++) { v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).project(this.cam); q = Math.max(q, Math.abs(v.x) / lx, Math.abs(v.y) / ly); } dist *= Math.min(1.5, Math.max(0.6, q)); }
    this.home = { t: ce.clone(), p: ce.clone().addScaledVector(dir, dist) }; this.goal = null;
    this.ctl.target.copy(ce); this.cam.position.copy(this.home.p); this.ctl.minDistance = dist * 0.08; this.ctl.maxDistance = dist * 1.8; this.cam.near = dist / 150; this.cam.far = dist * 6; this.cam.updateProjectionMatrix(); this.ctl.update();
    const R = sz.length() * 0.8, sc = this.key.shadow.camera; this.key.position.copy(ce).add(new THREE.Vector3(-0.5, 1.2, 0.9).multiplyScalar(R * 1.4)); this.key.target.position.copy(ce); sc.left = sc.bottom = -R; sc.right = sc.top = R; sc.near = 0.01; sc.far = R * 5; sc.updateProjectionMatrix();
    this.floor.position.set(ce.x, Math.min(bb.min.y, 0) - 0.002, ce.z); this.floor.scale.setScalar(R * 3);
    this.fx.enabled = id !== 'pv_module'; this.fx.radius = sz.length() * 0.05;
    this.tick = 0; this.paint(null); this.built = id; this.moved = true;
  }
  private moved = true;
  private place(t: number) { for (const { def, o } of this.parts) { const e = def.ex ?? [0, 0, 0]; o.position.set(e[0] * t, e[1] * t, e[2] * t); } }
  private home = { t: new THREE.Vector3(), p: new THREE.Vector3() }; private goal: { t: THREE.Vector3; p: THREE.Vector3; k?: number } | null = null;
  private spot = { at: 0, x: 0, y: 0, p: new THREE.Vector3() };
  /** 휠 확대: 가리킨 곳을 향해 다가가고, 축소하면 처음 구도로 돌아온다.
   *  OrbitControls의 휠은 화면 배율로 값을 나누고 설명 카드 위에서는 받지 못해 직접 처리한다 */
  private wheel(e: WheelEvent) {
    if (!this.parts.length || (this.dlg.classList.contains('narrow') && (e.target as Element).closest('.labs'))) return; // 좁은 화면의 설명 목록은 스크롤
    e.preventDefault(); e.stopPropagation();
    const d = (e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY) * (e.ctrlKey ? 5 : 1); if (!d) return;
    const k = Math.exp(Math.max(-150, Math.min(150, d)) * 0.0022), h = this.home, full = h.p.distanceTo(h.t), s = this.spot, now = performance.now();
    const t = (this.goal?.t ?? this.ctl.target).clone(), p = (this.goal?.p ?? this.cam.position).clone(), a = p.distanceTo(t), b = Math.min(this.ctl.maxDistance, Math.max(this.ctl.minDistance, a * k));
    if (b < a) {
      // 연속으로 굴리는 동안에는 처음 가리킨 지점을 유지한다
      if (now - s.at > 300 || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 6) {
        const q = this.r!.domElement.getBoundingClientRect(), rc = new THREE.Raycaster(); s.x = e.clientX; s.y = e.clientY;
        rc.setFromCamera(new THREE.Vector2(((e.clientX - q.left) / q.width) * 2 - 1, 1 - ((e.clientY - q.top) / q.height) * 2), this.cam);
        const hit = (e.target as Element).closest('.lab') ? undefined : rc.intersectObjects(this.parts.map((x) => x.o), true)[0];
        s.p.copy(hit ? hit.point : this.ctl.target);
      }
      t.sub(s.p).multiplyScalar(b / a).add(s.p); p.sub(s.p).multiplyScalar(b / a).add(s.p);
    } else {
      const dir = p.clone().sub(t).normalize(); t.lerp(h.t, full > a ? Math.min(1, (b - a) / (full - a)) : 1); p.copy(t).addScaledVector(dir, b);
    }
    s.at = now; this.goal = { t, p, k: 24 }; this.$('.all').hidden = false;
  }
  /** 부품을 고르면 그쪽으로 다가가고, 해제하면 전체 보기로 돌아간다 */
  private focus(id: string | null) {
    this.act = id; this.dlg.classList.toggle('zoom', !!id); this.$('.all').hidden = !id; this.paint(id); const p = this.parts.find((q) => q.def.id === id), h = this.home;
    if (!p) { this.goal = { t: h.t.clone(), p: h.p.clone() }; return; }
    const bb = new THREE.Box3().setFromObject(p.o), c = bb.getCenter(new THREE.Vector3()), full = h.p.distanceTo(h.t), t = p.anchor.clone().add(p.o.position).lerp(c, 0.4);
    const d = Math.min(full * 0.85, Math.max(full * 0.16, bb.getSize(new THREE.Vector3()).length() * 1.35)), dir = h.p.clone().sub(h.t).normalize();
    this.goal = { t, p: t.clone().addScaledVector(dir, d) };
  }
  /** 고른 부품만 남기고 나머지를 가라앉힌다 */
  private paint(id: string | null) {
    this.dirty = true;
    for (const p of this.parts) {
      const on = p.def.id === id; p.el?.classList.toggle('on', on); p.num?.classList.toggle('on', on); p.line?.classList.toggle('on', on); p.dot?.classList.toggle('on', on);
      for (const m of p.mats) { const u = (m.userData.o ??= { c: m.color.clone(), e: m.emissive.clone(), i: m.emissiveIntensity }); m.color.copy(u.c); m.emissive.copy(u.e); m.emissiveIntensity = u.i; if (id && !on) { m.color.multiplyScalar(0.4); m.emissiveIntensity *= 0.25; } }
    }
  }
  private resize() {
    const s = this.$('.stage'), w = Math.max(1, s.clientWidth), h = Math.max(1, s.clientHeight), cv = this.r!.domElement;
    const H = w > 700 ? h : Math.round(h * 0.52);
    if (cv.clientWidth !== w || cv.clientHeight !== H) { this.r!.setSize(w, H); this.dirty = true; this.cam.aspect = w / H; this.cam.updateProjectionMatrix(); }
    return [w, H];
  }
  private last = 0;
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    // 화면 주사율과 관계없이 같은 시간에 움직임이 끝나도록 경과 시간으로 계산한다
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000); this.last = now;
    const [w, h] = this.resize(), step = this.still ? 1 : 1 - Math.exp(-dt * 12), d = this.exT - this.ex;
    // 움직임이 있을 때만 다시 그린다
    if (Math.abs(d) > 0.0005) { this.ex += d * step; this.moved = true; }
    if (this.moved) { this.place(this.ex); this.r!.shadowMap.needsUpdate = true; this.moved = false; this.dirty = true; }
    if (this.goal) { const g = this.goal, q = this.still ? 1 : 1 - Math.exp(-dt * (g.k ?? 15)); this.ctl.target.lerp(g.t, q); this.cam.position.lerp(g.p, q); this.dirty = true; if (this.cam.position.distanceTo(g.p) < this.home.p.distanceTo(this.home.t) * 0.002) this.goal = null; }
    if (this.ctl.update()) this.dirty = true;
    if (this.dirty) { this.dirty = false; this.fx.render(this.scene, this.cam); }
    if (this.tick++ % 60 === 0 && this.parts.length) { this.info(); const v = values(this.id, this.ctx()); this.parts.forEach((p) => p.val && (p.val.textContent = v[p.def.id] ?? '')); }
    this.labels(w, h);
  };
  /** 설명을 좌우 두 줄로 나눠 겹치지 않게 쌓고 부품까지 선을 잇는다 (좁은 화면은 번호로 대신) */
  private labels(w: number, h: number) {
    const v = new THREE.Vector3(), list = this.parts.filter((p) => p.el).map((p) => { v.copy(p.anchor).add(p.o.position).project(this.cam); return { p, x: (v.x * 0.5 + 0.5) * w, y: (0.5 - v.y * 0.5) * h }; });
    const wide = w > 700;
    this.dlg.classList.toggle('narrow', !wide);
    if (!wide) { list.forEach(({ p, x, y }) => { p.line!.setAttribute('points', ''); p.dot!.setAttribute('cx', String(x)); p.dot!.setAttribute('cy', String(y)); p.dot!.setAttribute('r', '9'); p.num!.setAttribute('x', String(x)); p.num!.setAttribute('y', String(y + 4)); p.num!.style.display = ''; p.el!.style.transform = ''; }); return; }
    list.sort((a, b) => a.x - b.x); const half = Math.ceil(list.length / 2);
    [list.slice(0, half), list.slice(half)].forEach((col, side) => {
      col.sort((a, b) => a.y - b.y); const hs = col.map((c) => c.p.el!.offsetHeight + 10), tot = hs.reduce((a, b) => a + b, 0); let y = Math.max(8, 0);
      const ys = col.map((c, i) => { const t = Math.max(y, c.y - hs[i] / 2); y = t + hs[i]; return t; });
      // 아래로 넘치면 뒤에서부터 끌어올린다
      let lim = h - 8; for (let i = col.length - 1; i >= 0; i--) { ys[i] = Math.min(ys[i], lim - hs[i]); lim = ys[i]; }
      if (tot > h - 16) { let q = 8; col.forEach((_, i) => { ys[i] = q; q += (hs[i] * (h - 16)) / tot; }); }
      col.forEach(({ p, x, y: ay }, i) => {
        const lw = p.el!.offsetWidth, lx = side ? w - lw - 24 : 24, my = ys[i] + 18, ex = side ? lx - 4 : lx + lw + 4, kx = side ? ex - 26 : ex + 26;
        p.el!.style.transform = `translate(${lx}px,${ys[i].toFixed(1)}px)`; p.line!.setAttribute('points', `${ex},${my.toFixed(1)} ${kx},${my.toFixed(1)} ${x.toFixed(1)},${ay.toFixed(1)}`); p.dot!.setAttribute('cx', x.toFixed(1)); p.dot!.setAttribute('cy', ay.toFixed(1)); p.dot!.setAttribute('r', '4'); p.num!.style.display = 'none';
      });
    });
  }
}
