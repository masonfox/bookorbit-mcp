import { Permission } from "@bookorbit/types";
import { LOCAL_ROUTES } from "./routes";

const DETAIL = ":id";

@Controller("local")
@InteractiveOnly()
export class LocalController {
  @Get(LOCAL_ROUTES.list)
  @AllowApiKey()
  list() {}

  @Get(DETAIL)
  @RequirePermission(Permission.ManageApp)
  detail() {}
}
