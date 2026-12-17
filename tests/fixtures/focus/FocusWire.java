import com.self.phonetodo.domain.focus.FocusData;
import com.self.phonetodo.domain.focus.FocusModelKt;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

// Source-file mode, using the Android test runtime classpath. No Android build,
// account, profile, device, listening socket or generated file is required.
class FocusWire {
    static FocusData read(String file) throws Exception {
        return FocusModelKt.getFocusJson().decodeFromString(
            FocusData.Companion.serializer(), Files.readString(Path.of(file))).checked();
    }
    public static void main(String[] args) throws Exception {
        FocusData desktop = read(args[0]), mobile = read(args[1]);
        FocusData merged = FocusModelKt.mergeFocus(List.of(mobile, desktop, mobile)).checked();
        if (!merged.equals(FocusModelKt.mergeFocus(List.of(desktop, mobile)))) throw new AssertionError();
        System.out.println(merged.wire());
        Map<String, Integer> credits = FocusModelKt.awards(merged, Long.parseLong(args[2]), Map.of());
        if (!FocusModelKt.awards(merged, Long.parseLong(args[2]), credits).isEmpty()) throw new AssertionError();
        credits.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(System.out::println);
    }
}
