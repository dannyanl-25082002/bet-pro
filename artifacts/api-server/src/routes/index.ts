import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import authRouter from "./auth";
import usersRouter from "./users";
import walletRouter from "./wallet";
import sportsRouter from "./sports";
import leaguesRouter from "./leagues";
import teamsRouter from "./teams";
import eventsRouter from "./events";
import marketsRouter from "./markets";
import betsRouter from "./bets";
import depositsRouter from "./deposits";
import withdrawalsRouter from "./withdrawals";
import notificationsRouter from "./notifications";
import adminRouter from "./admin";
import reportsRouter from "./reports";
import favoritesRouter from "./favorites";
import supportRouter from "./support";

const router: IRouter = Router();

router.get("/healthz", (req, res) => {
  const result = HealthCheckResponse.parse({ status: "ok" });
  res.json(result);
});

router.use("/auth", authRouter);
router.use("/users", usersRouter);
router.use("/wallet", walletRouter);
router.use("/sports", sportsRouter);
router.use("/leagues", leaguesRouter);
router.use("/teams", teamsRouter);
router.use("/events", eventsRouter);
router.use("/markets", marketsRouter);
router.use("/bets", betsRouter);
router.use("/deposits", depositsRouter);
router.use("/withdrawals", withdrawalsRouter);
router.use("/notifications", notificationsRouter);
router.use("/admin", adminRouter);
router.use("/reports", reportsRouter);
router.use("/favorites", favoritesRouter);
router.use("/support", supportRouter);

export default router;
