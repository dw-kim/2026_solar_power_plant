import footprints from './footprints.json';

export interface Plant {
  id: keyof typeof footprints;
  name: string;
  region: string;
  /** 설비용량 (MW) */
  capacityMW: number;
  /** ESS 용량 (MWh). 공개 자료로 확인된 경우에만 기입 */
  essMWh?: number;
  essMW?: number;
  type: '지상 고정식' | '지상 단축 추적식' | '수상 부유식';
  since: string;
  operator: string;
  source: string;
  footprintSource: string;
  rings: [number, number][][];
  /** 변전소·ESS 부지. 없으면 부지 안에서 자동 배치. compact = 좁은 부지용 배치 */
  yard?: { lon: number; lat: number; rotDeg: number; compact?: boolean };
  /** 3D 배치의 근거 */
  layoutNote: string;
  tiltDeg: number;
  /** 송전선이 뻗는 방위각(도, 북=0). null이면 송전선로와 철탑을 그리지 않는다 */
  lineBearing: number | null;
  /** 실제 송전선로의 철탑 좌표 (전력이 흐르는 순서). 있으면 lineBearing 대신 쓴다. join = 변전소 인출선을 잇는 철탑 번호 */
  line?: { pts: [number, number][]; join: number; label: string };
}

const f = footprints as unknown as Record<string, [number, number][][]>;

export const PLANTS: Plant[] = [
  {
    id: 'solaseado', name: '솔라시도 태양광', region: '해남군 산이면 구성리', capacityMW: 98,
    essMWh: 306, essMW: 70, type: '지상 고정식', since: '2020-03', operator: '솔라시도태양광발전(한양·남부발전)',
    source: '아시아경제·머니투데이 보도', footprintSource: 'OpenStreetMap', rings: f.solaseado,
    yard: { lon: 126.4126, lat: 34.71, rotDeg: 12.6 }, tiltDeg: 20, lineBearing: 334, // 가장 가까운 삼호변전소 쪽. 실제 연결 여부는 미확인
    layoutNote: '패널 열, 변환기, ESS 부지는 위성영상에서 판독한 위치입니다.',
  },
  {
    id: 'jido', name: '신안 지도 태양광', region: '신안군 지도읍 태천리', capacityMW: 150,
    type: '지상 단축 추적식', since: '2022-01', operator: '한국남동발전·탑선',
    source: 'MTN 보도', footprintSource: 'OpenStreetMap', rings: f.jido.slice(0, 1), yard: { lon: 126.251144, lat: 35.016563, rotDeg: 0, compact: true }, tiltDeg: 0, lineBearing: 190,
    // OpenStreetMap way/1081106458. 전압·운영자 정보가 없고, 흐름 방향(북→남)과 변전소 인출 구간은 추정
    line: { pts: [[126.2547755, 35.0223747], [126.254636, 35.0217246], [126.253016, 35.0147085], [126.2510794, 35.0059166], [126.2507898, 35.0045941]], join: 2, label: '송전선로 (전압 미확인)' },
    layoutNote: '패널 열과 변환기는 위성영상에서 판독한 위치입니다. 남북 방향 열이라 추적식으로 추정했습니다. 변전소 위치는 확인되지 않아 빈터에 두었고, 영상에서 공사 중인 서쪽 구역은 뺐습니다. 송전선로는 OpenStreetMap에 등록된 위치이며, 변전소와 잇는 구간은 추정입니다.',
  },
  {
    id: 'anjwa', name: '신안 안좌 태양광', region: '신안군 안좌면 내호리', capacityMW: 96,
    type: '지상 고정식', since: '2020', operator: '안좌쏠라시티',
    source: 'Global Energy Monitor', footprintSource: 'OpenStreetMap', rings: f.anjwa, tiltDeg: 20, lineBearing: 72, // 가장 가까운 안좌변전소 쪽. 실제 연결 여부는 미확인
    layoutNote: '위성영상이 준공 전 촬영본이라 패널 위치를 알 수 없어, 부지 경계 안에 개념 배치했습니다.',
  },
  {
    id: 'yeonggwang', name: '영광 백수 태양광', region: '영광군 백수읍 하사리', capacityMW: 100,
    type: '지상 고정식', since: '2020', operator: '한국중부발전',
    source: 'Global Energy Monitor', footprintSource: 'OpenStreetMap', rings: f.yeonggwang.slice(0, 1), yard: { lon: 126.334485, lat: 35.261218, rotDeg: 0, compact: true }, tiltDeg: 10, lineBearing: 20,
    layoutNote: '패널 열, 변환기, 변전소 부지는 위성영상에서 판독한 위치입니다. 경사각은 열 간격으로 추정했습니다.',
  },
  {
    id: 'haechang', name: '해창만 수상태양광', region: '고흥군 포두면 해창만', capacityMW: 98,
    type: '수상 부유식', since: '2023', operator: '고흥신에너지',
    source: 'Global Energy Monitor·아시아경제', footprintSource: '위성영상 판독', rings: f.haechang,
    yard: { lon: 127.3795, lat: 34.5788, rotDeg: 0 }, tiltDeg: 12, lineBearing: 170,
    layoutNote: '패널 열과 강가 변환기는 위성영상에서 판독한 위치입니다. 변전소 위치는 확인되지 않아 임의로 두었습니다.',
  },
  {
    id: 'smg1', name: '새만금 육상태양광 1호', region: '군산시 새만금 산업단지 인근', capacityMW: 99,
    type: '지상 고정식', since: '2021-12', operator: '새만금희망태양광(남동발전·현대엔지니어링 등)',
    source: '언론 보도·OpenStreetMap', footprintSource: 'OpenStreetMap', rings: f.smg1, tiltDeg: 20, lineBearing: null,
    layoutNote: '위성영상이 준공 전 촬영본이라 패널 위치를 알 수 없어, 부지 경계 안에 개념 배치했습니다.',
  },
  {
    id: 'smg3', name: '새만금 육상태양광 3호', region: '군산시 새만금 산업단지 인근', capacityMW: 99,
    type: '지상 고정식', since: '2022-03', operator: '새만금세빛발전소(중부발전 등)',
    source: '언론 보도·OpenStreetMap', footprintSource: 'OpenStreetMap', rings: f.smg3, tiltDeg: 20, lineBearing: null,
    layoutNote: '위성영상이 준공 전 촬영본이라 패널 위치를 알 수 없어, 부지 경계 안에 개념 배치했습니다.',
  },
];
