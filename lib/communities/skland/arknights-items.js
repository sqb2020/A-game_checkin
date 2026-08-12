const ARKNIGHTS_REWARD_ICONS = Object.freeze({
  "2002": {
    name: "初级作战记录",
    file: "2002.png",
    sourceIconId: "sprite_exp_card_t2",
  },
  "31043": {
    name: "半自然溶剂",
    file: "31043.png",
    sourceIconId: "MTL_SL_SS",
  },
  "3302": {
    name: "技巧概要·卷2",
    file: "3302.png",
    sourceIconId: "MTL_SKILL2",
  },
  "4001": {
    name: "龙门币",
    file: "4001.png",
    sourceIconId: "GOLD",
  },
  "4003": {
    name: "合成玉",
    file: "4003.png",
    sourceIconId: "DIAMOND_SHD",
  },
})

export function localArknightsRewardIcon(resource, { allowNameOnly = false } = {}) {
  const resourceId = String(resource?.id ?? resource?.resourceId ?? "")
  const item = resourceId
    ? ARKNIGHTS_REWARD_ICONS[resourceId]
    : allowNameOnly
      ? Object.values(ARKNIGHTS_REWARD_ICONS).find(
          entry => entry.name === String(resource?.name ?? ""),
        )
      : undefined
  if (!item || item.name !== String(resource?.name ?? "")) return undefined
  return `reward/icons/items/arknights/${item.file}`
}

export { ARKNIGHTS_REWARD_ICONS }
