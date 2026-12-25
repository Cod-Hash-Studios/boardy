import type { StatsNumbersDTO } from "@app/types/modules/stats/dto";
import type { ProductNumbers } from "./numbers";

/** Typed by the DTO, so a field the numbers gain or lose without the DTO is a compile error. */
export function toStatsNumbersDTO(numbers: ProductNumbers): StatsNumbersDTO {
  return numbers;
}
