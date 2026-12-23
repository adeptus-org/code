interface Named {
  readonly id: string
  readonly key?: string | number | undefined
}

/** Keys a control by its `id`. A component builds its control only once, and without a key the next
 * control drawn at the same place would go on as this one: with its element, its focus and its type. */
export const keyed = <P extends Named>(props: P): P => ({ ...props, key: props.key ?? props.id })
