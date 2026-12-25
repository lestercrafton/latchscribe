#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <time.h>
extern CFDictionaryRef IOReportCopyChannelsInGroup(CFStringRef,CFStringRef,uint64_t,uint64_t,uint64_t);
extern CFTypeRef IOReportCreateSubscription(void *, CFMutableDictionaryRef, CFMutableDictionaryRef *, uint64_t, CFTypeRef);
extern CFDictionaryRef IOReportCreateSamples(CFTypeRef,CFMutableDictionaryRef,CFTypeRef);
extern CFDictionaryRef IOReportCreateSamplesDelta(CFDictionaryRef,CFDictionaryRef,CFTypeRef);
extern int64_t IOReportSimpleGetIntegerValue(CFDictionaryRef,int);
extern CFStringRef IOReportChannelGetChannelName(CFDictionaryRef);
extern CFStringRef IOReportChannelGetUnitLabel(CFDictionaryRef);
static void txt(CFStringRef x,char *s) { *s=0; if (x) CFStringGetCString(x,s,128,kCFStringEncodingUTF8); }
int main(int argc, char **argv) {
 CFDictionaryRef channels=IOReportCopyChannelsInGroup(CFSTR("Energy Model"),NULL,0,0,0);
 if(!channels) return 1;
 CFMutableDictionaryRef g=CFDictionaryCreateMutableCopy(NULL,0,channels),sel=NULL;
 CFTypeRef sub=IOReportCreateSubscription(NULL,g,&sel,0,NULL);
 if (!sub) return 2;
 CFDictionaryRef last=IOReportCreateSamples(sub,g,NULL);
 if (!last) return 3;
 puts("ready"); fflush(stdout);
 char line[80];
 while(fgets(line,sizeof(line),stdin)) {
    CFDictionaryRef sample=IOReportCreateSamples(sub,g,NULL);
    if(!sample) return 4;
    CFDictionaryRef diff=IOReportCreateSamplesDelta(last,sample,NULL);
    if(!diff) return 5;
    CFArrayRef a=CFDictionaryGetValue(diff,CFSTR("IOReportChannels"));
    if (!a) return 6;
    for(CFIndex i=0;i<CFArrayGetCount(a);i++){
        CFDictionaryRef row=CFArrayGetValueAtIndex(a,i);
        char name[128],unit[128];
        txt(IOReportChannelGetChannelName(row),name);
        txt(IOReportChannelGetUnitLabel(row),unit);
        long long n=IOReportSimpleGetIntegerValue(row,0);
        if(argc>1 || !strcmp(name,"CPU Energy") || !strcmp(name,"GPU Energy") || !strcmp(name,"DRAM0") || !strcmp(name,"ANE0")) printf("%s\t%s\t%lld\n",name,unit,n);
    }
    puts("end");fflush(stdout);
    CFRelease(diff);CFRelease(last);last=sample;
 }
 return 0;
}
