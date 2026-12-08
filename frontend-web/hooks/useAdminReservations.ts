import { useQuery } from "@tanstack/react-query";
import {
  adminReservationsService,
  type AdminReservationStatusFilter,
} from "@/services/adminReservationsService";

export function useAdminReservations(status: AdminReservationStatusFilter = "active") {
  return useQuery({
    queryKey: ["admin-reservations", status],
    queryFn: () => adminReservationsService.list(status),
  });
}
