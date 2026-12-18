import {
  LIBRARY_STATS_ROUTES,
  NESTED_ROUTES,
  Permission,
  STATISTICS_BOOKS_QUERY_ROUTE,
} from "@bookorbit/types";

@Controller("statistics")
@RequirePermission(Permission.ViewStats)
export class StatsController {
  @Get(LIBRARY_STATS_ROUTES.overview)
  overview() {}

  @Get(LIBRARY_STATS_ROUTES.formats)
  @RequireAppAttest()
  formats() {}

  @Get(NESTED_ROUTES.cards.growth)
  growth() {}

  @Post(STATISTICS_BOOKS_QUERY_ROUTE)
  @KeyReadSafe()
  query() {}
}
