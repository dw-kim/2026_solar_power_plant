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
  /** 송전선이 뻗는 방위각(도, 북=0) */
  lineBearing: number;
}

const f = footprints as unknown as Record<string, [number, number][][]>;

export const PLANTS: Plant[] = [
  {
    id: 'solaseado', name: '솔라시도 태양광', region: '해남군 산이면 구성리', capacityMW: 98,
    essMWh: 306, essMW: 70, type: '지상 고정식', since: '2020-03', operator: '솔라시도태양광발전(한양·남부발전)',
    source: '아시아경제·머니투데이 보도', footprintSource: 'OpenStreetMap', rings: f.solaseado,
    yard: { lon: 126.4126, lat: 34.71, rotDeg: 12.6 }, tiltDeg: 20, lineBearing: 60,
    layoutNote: '패널 열, 변환기, ESS 부지는 위성영상에서 판독한 위치입니다.',
  },
  {
    id: 'jido', name: '신안 지도 태양광', region: '신안군 지도읍 태천리', capacityMW: 150,
    type: '지상 단축 추적식', since: '2022-01', operator: '한국남동발전·탑선',
    source: 'MTN 보도', footprintSource: 'OpenStreetMap', rings: f.jido.slice(0, 1), yard: { lon: 126.251144, lat: 35.016563, rotDeg: 0, compact: true }, tiltDeg: 0, lineBearing: 100,
    layoutNote: '패널 열과 변환기는 위성영상에서 판독한 위치입니다. 남북 방향 열이라 추적식으로 추정했습니다. 변전소 위치는 확인되지 않아 빈터에 두었고, 영상에서 공사 중인 서쪽 구역은 뺐습니다.',
  },
  {
    id: 'anjwa', name: '신안 안좌 태양광', region: '신안군 안좌면 내호리', capacityMW: 96,
    type: '지상 고정식', since: '2020', operator: '안좌쏠라시티',
    source: 'Global Energy Monitor', footprintSource: 'OpenStreetMap', rings: f.anjwa, tiltDeg: 20, lineBearing: 60,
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
];
