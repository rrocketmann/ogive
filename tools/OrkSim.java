import info.openrocket.core.document.OpenRocketDocument;
import info.openrocket.core.document.Simulation;
import info.openrocket.core.file.GeneralRocketLoader;
import info.openrocket.core.logging.Warning;
import info.openrocket.core.logging.WarningSet;
import info.openrocket.core.rocketcomponent.FlightConfigurationId;
import info.openrocket.core.simulation.FlightData;
import info.openrocket.core.simulation.FlightDataBranch;
import info.openrocket.core.simulation.FlightDataType;
import info.openrocket.core.simulation.FlightEvent;
import info.openrocket.core.simulation.SimulationOptions;
import info.openrocket.core.startup.OpenRocketCore;

import java.io.File;
import java.io.PrintStream;
import java.util.List;
import java.util.Locale;

/**
 * Headless flight of one simulation in an .ork file, using the installed
 * OpenRocket jar. Prints a single JSON object on stdout. OpenRocket's own
 * log lines are sent to stderr.
 *
 * Arguments: file simIndex wind rodMeters rodDegrees configId
 * A "-" leaves that override alone.
 */
public class OrkSim {
    public static void main(String[] args) throws Exception {
        PrintStream realOut = System.out;
        System.setOut(System.err);
        Locale.setDefault(Locale.US);
        if (args.length < 1) {
            realOut.println("{\"error\":\"usage: OrkSim file [sim] [wind] [rod] [angleDeg] [configId]\"}");
            System.exit(2);
        }
        try {
            OpenRocketCore.initialize();
            GeneralRocketLoader loader = new GeneralRocketLoader(new File(args[0]));
            OpenRocketDocument doc = loader.load();
            int simIndex = args.length > 1 && !args[1].equals("-") ? Integer.parseInt(args[1]) : 0;
            if (simIndex < 0 || simIndex >= doc.getSimulationCount()) {
                throw new IllegalArgumentException("Simulation index " + simIndex + " is out of range.");
            }
            Simulation sim = doc.getSimulation(simIndex);
            SimulationOptions opt = sim.getOptions();
            if (args.length > 2 && !args[2].equals("-")) opt.setWindSpeedAverage(Double.parseDouble(args[2]));
            if (args.length > 3 && !args[3].equals("-")) opt.setLaunchRodLength(Double.parseDouble(args[3]));
            if (args.length > 4 && !args[4].equals("-")) {
                opt.setLaunchRodAngle(Math.toRadians(Double.parseDouble(args[4])));
            }
            if (args.length > 5 && !args[5].equals("-") && args[5].length() > 0) {
                sim.setFlightConfigurationId(new FlightConfigurationId(args[5]));
            }
            sim.simulate();
            realOut.println(toJson(sim, opt));
        } catch (Throwable err) {
            String msg = err.getMessage() == null ? err.toString() : err.getMessage();
            realOut.println("{\"error\":" + quote(msg) + "}");
            err.printStackTrace(System.err);
            System.exit(1);
        }
    }

    static String toJson(Simulation sim, SimulationOptions opt) {
        FlightData data = sim.getSimulatedData();
        if (data == null || data.getBranchCount() < 1) {
            return "{\"error\":\"OpenRocket returned no flight data\"}";
        }
        FlightDataBranch branch = data.getBranch(0);
        double longest = branch.getLength() == 0 ? 0 : branch.getLast(FlightDataType.TYPE_TIME);
        for (int i = 1; i < data.getBranchCount(); i++) {
            FlightDataBranch b = data.getBranch(i);
            if (b.getLength() == 0) continue;
            double end = b.getLast(FlightDataType.TYPE_TIME);
            if (end > longest) {
                longest = end;
                branch = b;
            }
        }
        int n = branch.getLength();
        int stride = Math.max(1, (int) Math.ceil(n / 3000.0));
        StringBuilder sb = new StringBuilder(n * 24);
        sb.append("{\"engine\":\"openrocket\",\"name\":").append(quote(sim.getName()));
        sb.append(",\"version\":\"24.12\"");
        sb.append(",\"summary\":{");
        sb.append("\"apogee\":").append(num(data.getMaxAltitude()));
        sb.append(",\"maxVelocity\":").append(num(data.getMaxVelocity()));
        sb.append(",\"maxAcceleration\":").append(num(data.getMaxAcceleration()));
        sb.append(",\"flightTime\":").append(num(data.getFlightTime()));
        sb.append(",\"timeToApogee\":").append(num(data.getTimeToApogee()));
        sb.append("}");
        sb.append(",\"wind\":").append(num(opt.getWindSpeedAverage()));
        sb.append(",\"rodLength\":").append(num(opt.getLaunchRodLength()));
        sb.append(",\"rodAngle\":").append(num(Math.toDegrees(opt.getLaunchRodAngle())));
        sb.append(",\"warnings\":[");
        WarningSet warnings = data.getWarningSet();
        boolean first = true;
        if (warnings != null) {
            for (Warning w : warnings) {
                if (!first) sb.append(',');
                first = false;
                sb.append(quote(w.toString()));
            }
        }
        sb.append("],\"events\":[");
        first = true;
        for (FlightEvent ev : branch.getEvents()) {
            if (!first) sb.append(',');
            first = false;
            sb.append("{\"t\":").append(num(ev.getTime()));
            sb.append(",\"type\":").append(quote(ev.getType().name())).append('}');
        }
        sb.append("],\"rows\":[");
        first = true;
        List<Double> time = branch.get(FlightDataType.TYPE_TIME);
        for (int i = 0; i < n; i += stride) {
            int k = (i + stride >= n) ? n - 1 : i;
            if (!first) sb.append(',');
            first = false;
            appendRow(sb, branch, k);
            if (k == n - 1) break;
        }
        sb.append("]}");
        return sb.toString();
    }

    static void appendRow(StringBuilder sb, FlightDataBranch branch, int i) {
        sb.append('[');
        sb.append(num(get(branch, FlightDataType.TYPE_TIME, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_ALTITUDE, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_POSITION_X, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_POSITION_Y, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_VELOCITY_Z, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_VELOCITY_TOTAL, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_ORIENTATION_THETA, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_ORIENTATION_PHI, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_THRUST_FORCE, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_MASS, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_ACCELERATION_TOTAL, i))).append(',');
        sb.append(num(get(branch, FlightDataType.TYPE_ACCELERATION_Z, i)));
        sb.append(']');
    }

    static double get(FlightDataBranch branch, FlightDataType type, int i) {
        Double v = branch.getByIndex(type, i);
        if (v == null || v.isNaN() || v.isInfinite()) return 0;
        return v;
    }

    static String num(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return "0";
        return String.format(Locale.US, "%.6g", v);
    }

    static String quote(String s) {
        if (s == null) s = "";
        StringBuilder sb = new StringBuilder(s.length() + 2);
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') sb.append('\\').append(c);
            else if (c == '\n') sb.append("\\n");
            else if (c < 32) sb.append(' ');
            else sb.append(c);
        }
        sb.append('"');
        return sb.toString();
    }
}
