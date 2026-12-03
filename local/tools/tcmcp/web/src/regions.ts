export const PUBLIC_REGIONS: { id: string; name: string }[] = [
  { id: "ap-guangzhou", name: "Guangzhou" },
  { id: "ap-shanghai", name: "Shanghai" },
  { id: "ap-nanjing", name: "Nanjing" },
  { id: "ap-beijing", name: "Beijing" },
  { id: "ap-chengdu", name: "Chengdu" },
  { id: "ap-chongqing", name: "Chongqing" },
  { id: "ap-hongkong", name: "Hong Kong (China)" },
  { id: "ap-singapore", name: "Singapore" },
  { id: "ap-tokyo", name: "Tokyo" },
  { id: "ap-seoul", name: "Seoul" },
  { id: "ap-bangkok", name: "Bangkok" },
  { id: "ap-jakarta", name: "Jakarta" },
  { id: "ap-mumbai", name: "Mumbai" },
  { id: "na-ashburn", name: "Virginia" },
  { id: "na-siliconvalley", name: "Silicon Valley" },
  { id: "eu-frankfurt", name: "Frankfurt" },
  { id: "sa-saopaulo", name: "Sao Paulo" },
];

export function resolveRegions(remote?: { id: string; name: string }[]): { id: string; name: string }[] {
  return remote?.length ? remote : PUBLIC_REGIONS;
}
