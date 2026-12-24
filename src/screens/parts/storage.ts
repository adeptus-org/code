import { Option } from "effect"

export const crewsKey = "adeptus-code:crews"

// Draft text stays in this tab. The IDs of the last pair opened, and which crews are open, survive
// closing it.
const storageOf = (key: string) => (key === lastPair || key === crewsKey ? localStorage : sessionStorage)
export const readStored = Option.liftThrowable((key: string) => storageOf(key).getItem(key))
export const saveStored = Option.liftThrowable((key: string, value: string) => {
  const storage = storageOf(key)
  if (value === "") storage.removeItem(key)
  else storage.setItem(key, value)
})
export const lastPair = "adeptus-code:pair"
