package com.viluong.ai.business;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Calendar;
import java.util.Locale;

/** Offline Vietnamese lunar calendar (UTC+7, Ho Ngoc Duc astronomical algorithm). */
public final class VietnameseLunarCalendar {
    private static final double PI = Math.PI;
    private VietnameseLunarCalendar() {}

    private static int jdFromDate(int dd, int mm, int yy) {
        int a = (14 - mm) / 12;
        int y = yy + 4800 - a;
        int m = mm + 12 * a - 3;
        int jd = dd + (153 * m + 2) / 5 + 365 * y + y / 4 - y / 100 + y / 400 - 32045;
        if (jd < 2299161) jd = dd + (153 * m + 2) / 5 + 365 * y + y / 4 - 32083;
        return jd;
    }
    private static double newMoon(int k) {
        double T = k / 1236.85, T2 = T*T, T3 = T2*T, dr = PI/180;
        double Jd1 = 2415020.75933 + 29.53058868*k + 0.0001178*T2 - 0.000000155*T3;
        Jd1 += 0.00033*Math.sin((166.56 + 132.87*T - 0.009173*T2)*dr);
        double M = 359.2242 + 29.10535608*k - 0.0000333*T2 - 0.00000347*T3;
        double Mpr = 306.0253 + 385.81691806*k + 0.0107306*T2 + 0.00001236*T3;
        double F = 21.2964 + 390.67050646*k - 0.0016528*T2 - 0.00000239*T3;
        double C1 = (0.1734 - 0.000393*T)*Math.sin(M*dr) + 0.0021*Math.sin(2*dr*M);
        C1 -= 0.4068*Math.sin(Mpr*dr) + 0.0161*Math.sin(2*dr*Mpr) + 0.0004*Math.sin(3*dr*Mpr);
        C1 += 0.0104*Math.sin(2*dr*F) - 0.0051*Math.sin(dr*(M+Mpr));
        C1 -= 0.0074*Math.sin(dr*(M-Mpr)) + 0.0004*Math.sin(dr*(2*F+M));
        C1 -= 0.0004*Math.sin(dr*(2*F-M)) - 0.0006*Math.sin(dr*(2*F+Mpr));
        C1 += 0.0010*Math.sin(dr*(2*F-Mpr)) + 0.0005*Math.sin(dr*(2*Mpr+M));
        double deltat = T < -11 ? 0.001 + 0.000839*T + 0.0002261*T2 - 0.00000845*T3 - 0.000000081*T*T3
                : -0.000278 + 0.000265*T + 0.000262*T2;
        return Jd1 + C1 - deltat;
    }
    private static int sunLongitude(double jdn) {
        double T = (jdn - 2451545.0)/36525, T2=T*T, dr=PI/180;
        double M=357.52910 + 35999.05030*T - 0.0001559*T2 - 0.00000048*T*T2;
        double L0=280.46645 + 36000.76983*T + 0.0003032*T2;
        double DL=(1.914600 - 0.004817*T - 0.000014*T2)*Math.sin(dr*M);
        DL += (0.019993 - 0.000101*T)*Math.sin(2*dr*M) + 0.000290*Math.sin(3*dr*M);
        double L=(L0+DL)*dr; L -= PI*2*Math.floor(L/(PI*2));
        return (int)Math.floor(L/PI*6);
    }
    private static int newMoonDay(int k, double tz) { return (int)Math.floor(newMoon(k)+0.5+tz/24); }
    private static int sunLongitudeSector(int day, double tz) { return sunLongitude(day-0.5-tz/24); }
    private static int getNewMoonDay(int k, double tz) { return newMoonDay(k,tz); }
    private static int getLunarMonth11(int yy, double tz) {
        int off=jdFromDate(31,12,yy)-2415021, k=(int)Math.floor(off/29.530588853);
        int nm=getNewMoonDay(k,tz), sun=sunLongitudeSector(nm,tz);
        if(sun>=9) nm=getNewMoonDay(k-1,tz);
        return nm;
    }
    private static int getLeapMonthOffset(int a11, double tz) {
        int k=(int)Math.floor(0.5+(a11-2415021.076998695)/29.530588853), last=0, i=1;
        int arc=sunLongitudeSector(getNewMoonDay(k+i,tz),tz);
        do { last=arc; i++; arc=sunLongitudeSector(getNewMoonDay(k+i,tz),tz); } while(arc!=last && i<14);
        return i-1;
    }
    public static int[] fromSolar(LocalDate date) {
        int dd=date.getDayOfMonth(), mm=date.getMonthValue(), yy=date.getYear();
        double tz=7.0;
        int dayNumber=jdFromDate(dd,mm,yy), k=(int)Math.floor((dayNumber-2415021.076998695)/29.530588853);
        int monthStart=getNewMoonDay(k+1,tz); if(monthStart>dayNumber) monthStart=getNewMoonDay(k,tz);
        int a11=getLunarMonth11(yy,tz), b11=a11, lunarYear;
        if(a11>=monthStart) { lunarYear=yy; a11=getLunarMonth11(yy-1,tz); }
        else { lunarYear=yy+1; b11=getLunarMonth11(yy+1,tz); }
        int lunarDay=dayNumber-monthStart+1, diff=(int)Math.floor((monthStart-a11)/29.0), lunarMonth=diff+11, lunarLeap=0;
        if(b11-a11>365) {
            int leapDiff=getLeapMonthOffset(a11,tz);
            if(diff>=leapDiff) { lunarMonth=diff+10; if(diff==leapDiff) lunarLeap=1; }
        }
        if(lunarMonth>12) lunarMonth-=12;
        if(lunarMonth>=11 && diff<4) lunarYear--;
        return new int[]{lunarDay,lunarMonth,lunarYear,lunarLeap};
    }
    public static String holidayLabel(LocalDate d, int lunarDay, int lunarMonth) {
        int m=d.getMonthValue(), day=d.getDayOfMonth();
        if(m==1&&day==1) return "Tết Dương lịch";
        if(m==4&&day==30) return "Ngày Giải phóng 30/4";
        if(m==5&&day==1) return "Quốc tế Lao động";
        if(m==9&&day==2) return "Quốc khánh";
        if(m==10&&day==20) return "Ngày Phụ nữ Việt Nam";
        if(m==11&&day==20) return "Ngày Nhà giáo Việt Nam";
        if(lunarMonth==1&&lunarDay==1) return "Tết Nguyên Đán";
        if(lunarMonth==1&&lunarDay==2) return "Mùng 2 Tết";
        if(lunarMonth==1&&lunarDay==3) return "Mùng 3 Tết";
        if(lunarMonth==3&&lunarDay==10) return "Giỗ Tổ Hùng Vương";
        if(lunarMonth==7&&lunarDay==15) return "Vu Lan";
        if(lunarMonth==8&&lunarDay==15) return "Tết Trung thu";
        if(lunarDay==1) return "Mùng 1 âm lịch";
        if(lunarDay==15) return "Ngày rằm";
        return "";
    }
}
